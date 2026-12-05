"""Public directory and private veteran API for OneVet Network."""
import base64
from asyncio import gather
import json
import os
from pathlib import Path
from typing import Annotated, Literal
from urllib.parse import urlsplit
from uuid import UUID

import httpx
from dotenv import load_dotenv
from fastapi import Depends, FastAPI, HTTPException, Path as ApiPath, Query, Request
from fastapi.exception_handlers import request_validation_exception_handler
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt

if __package__:
    from . import administration
    from .recommendation_delivery import EmailDeliveryError, EmailUnavailable, email_recommendations, format_recommendations
    from .recommendations import rank_programs
else:
    import administration
    from recommendation_delivery import EmailDeliveryError, EmailUnavailable, email_recommendations, format_recommendations
    from recommendations import rank_programs

load_dotenv(Path(__file__).with_name('.env'))
app = FastAPI(title='OneVet Network API', version='0.1.0')
local_origins = ['http://localhost:5173', 'http://127.0.0.1:5173']
configured_origins = [origin.strip().rstrip('/') for origin in os.getenv('CORS_ALLOWED_ORIGINS', '').split(',')]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[*local_origins, *(origin for origin in configured_origins if origin.startswith('https://') and '*' not in origin)],
    allow_methods=['GET', 'PATCH', 'PUT', 'POST', 'DELETE'],
    allow_headers=['Authorization', 'Content-Type'],
)


@app.middleware('http')
async def prevent_private_caching(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path.rstrip('/')
    private_paths = ('/api/profile', '/api/assessment', '/api/assessment/draft', '/api/assessments',
                     '/api/recommendations', '/api/saved-programs', '/api/referrals')
    if path in private_paths or path.startswith(('/api/assessments/', '/api/saved-programs/', '/api/referrals/',
                                                 '/api/admin/', '/api/provider/', '/api/shared-', '/api/privacy/')) or path.endswith('/report'):
        response.headers['Cache-Control'] = 'private, no-store'
    return response

ORGANIZATION_FIELDS = 'id,name,organization_type,description,website_url,contact_email,contact_phone'
PROGRAM_FIELDS = (
    'id,organization_id,name,description,eligibility_notes,website_url,application_url,'
    'contact_email,contact_phone,delivery_mode,last_verified_at,'
    'program_categories(service_categories(id,name,slug)),'
    'program_service_areas(area_type,state_code,city),'
    'eligibility_criteria(criterion_name,criterion_description,source_url)'
)

ASSESSMENT_PREFERENCES = 'preferred_state_code,preferred_city,local_only,nonprofit_only'
ASSESSMENT_NEEDS = 'assessment_needs(service_categories(id,name,slug))'


def legacy_key_role(key):
    try:
        payload = key.split('.')[1]
        claims = json.loads(base64.urlsafe_b64decode(payload + '=' * (-len(payload) % 4)))
        return claims.get('role') if isinstance(claims, dict) else None
    except (ValueError, IndexError, UnicodeDecodeError):
        return None


def public_key(key):
    """Accept only keys that use the anonymous database role."""
    return key.startswith('sb_publishable_') or legacy_key_role(key) == 'anon'

def supabase_config():
    url = os.getenv('SUPABASE_URL', '').rstrip('/')
    key = os.getenv('SUPABASE_PUBLISHABLE_KEY', '').strip()
    if not url or not key:
        raise HTTPException(503, 'Database is not configured. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY in backend/.env.')
    if not public_key(key):
        raise HTTPException(503, 'Configure a Supabase publishable key or legacy anon key. Privileged keys are not accepted.')
    try:
        endpoint = urlsplit(url)
        local = endpoint.scheme == 'http' and endpoint.hostname in ('localhost', '127.0.0.1', '::1')
        valid_origin = endpoint.hostname and not (endpoint.username or endpoint.password or endpoint.path or endpoint.query or endpoint.fragment)
    except ValueError:
        valid_origin = False
    if not valid_origin or (endpoint.scheme != 'https' and not local):
        raise HTTPException(503, 'SUPABASE_URL must be an HTTPS project origin or a local Supabase origin.')
    return url, key


async def read_table(table, params):
    url, key = supabase_config()
    headers = {'apikey': key}
    if not key.startswith('sb_publishable_'):
        headers['Authorization'] = f'Bearer {key}'
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.get(f'{url}/rest/v1/{table}', params=params, headers=headers)
        response.raise_for_status()
        rows = response.json()
        if not isinstance(rows, list):
            raise ValueError('Expected database rows')
        return rows
    except (httpx.HTTPError, ValueError):
        # Avoid returning upstream errors that can include internal database details.
        raise HTTPException(502, 'Could not read Supabase. Check the project URL, public key, Data API access, and read policies.') from None

class DirectoryFilters:
    def __init__(
        self,
        q: Annotated[str, Query(max_length=200)] = '',
        category: Annotated[str, Query(max_length=100)] = '',
        state: Annotated[str, Query(pattern=r'^([A-Za-z]{2})?$')] = '',
        city: Annotated[str, Query(max_length=80)] = '',
        area_type: Literal['', 'nationwide', 'statewide', 'local', 'unknown'] = '',
        organization_type: Literal['', 'vso', 'nonprofit', 'government', 'other'] = '',
        delivery_mode: Literal['', 'in_person', 'online', 'hybrid'] = '',
        eligibility_documented: bool = False,
        sort: Literal['', 'relevance', 'alphabetical'] = 'relevance',
    ):
        self.keyword = q.strip().casefold()
        self.category = category
        self.state = state.upper()
        self.city = city.strip().casefold()
        self.area_type = area_type
        self.organization_type = organization_type
        self.delivery_mode = delivery_mode
        self.eligibility_documented = eligibility_documented
        self.relevance = sort != 'alphabetical' and bool(self.keyword)
        if self.city and not self.state:
            raise HTTPException(422, 'Select a state or territory before filtering by city.')

    @property
    def filters_programs(self):
        return any((self.keyword, self.category, self.state, self.area_type, self.delivery_mode, self.eligibility_documented))

    def matches_area(self, areas):
        if self.area_type == 'unknown':
            return not areas and not self.state
        if not self.area_type and not self.state:
            return True
        for area in areas:
            kind = area['area_type']
            if self.area_type and self.area_type != kind:
                continue
            if not self.state or kind == 'nationwide':
                return True
            if area.get('state_code') == self.state and (
                kind == 'statewide' or not self.city or (area.get('city') or '').strip().casefold() == self.city
            ):
                return True
        return False

    def rank(self, program, organization):
        if self.organization_type and organization.get('organization_type') != self.organization_type:
            return None
        if self.delivery_mode and program.get('delivery_mode') != self.delivery_mode:
            return None
        if self.eligibility_documented and not documented_eligibility(program):
            return None

        areas = program['program_service_areas']
        categories = [link['service_categories'] for link in program['program_categories'] if link.get('service_categories')]
        if not self.matches_area(areas) or (self.category and not any(item['slug'] == self.category for item in categories)):
            return None
        if not self.keyword:
            return 0

        name = program['name'].casefold()
        provider = (organization.get('name') or '').casefold()
        category_names = ' '.join(item['name'] for item in categories).casefold()
        text = ' '.join(str(value or '') for value in [
            name, program.get('description'), program.get('eligibility_notes'), provider, organization.get('description'),
            category_names, *[f"{area.get('city') or ''} {area.get('state_code') or ''} {area['area_type']}" for area in areas],
        ]).casefold()
        if self.keyword not in text:
            return None
        return 1 + 8 * (self.keyword == name) + 4 * (self.keyword in name) + 2 * (self.keyword in provider) + (self.keyword in category_names)

    def order(self, ranked):
        return [row for row, score in sorted(ranked, key=lambda item: (
            -item[1] if self.relevance else 0, item[0]['name'].casefold(), item[0]['id'],
        ))]


def documented_eligibility(program):
    return bool(program.get('last_verified_at')) and any(
        criterion.get('criterion_description', '').strip()
        and (criterion.get('source_url') or '').lower().startswith(('https://', 'http://'))
        for criterion in program.get('eligibility_criteria', [])
    )

@app.get('/api/health')
async def health():
    return {'status': 'ok', 'database_configured': bool(os.getenv('SUPABASE_URL') and os.getenv('SUPABASE_PUBLISHABLE_KEY'))}

@app.get('/api/organizations')
async def organizations(
    filters: Annotated[DirectoryFilters, Depends()],
    limit: Annotated[int | None, Query(ge=1, le=100)] = None,
):
    params = {'select': f'{ORGANIZATION_FIELDS},programs({PROGRAM_FIELDS})', 'order': 'name.asc', 'programs.status': 'eq.published'}
    if filters.organization_type:
        params['organization_type'] = f'eq.{filters.organization_type}'
    if limit is not None and not filters.filters_programs:
        params['limit'] = limit
    rows = await read_table('organizations', params)
    if not filters.filters_programs:
        return rows[:limit]
    ranked = []
    for row in rows:
        programs = [(program, rank) for program in row['programs'] if (rank := filters.rank(program, row)) is not None]
        if programs:
            ranked.append(({**row, 'programs': filters.order(programs)}, max(rank for _, rank in programs)))
    return filters.order(ranked)[:limit]

@app.get('/api/organizations/{organization_id}')
async def organization_detail(organization_id: Annotated[int, ApiPath(gt=0, le=9223372036854775807)]):
    rows = await read_table('organizations', {'select': f'{ORGANIZATION_FIELDS},programs({PROGRAM_FIELDS})', 'id': f'eq.{organization_id}', 'programs.status': 'eq.published'})
    if not rows:
        raise HTTPException(404, 'Organization not found.')
    return rows[0]

@app.get('/api/programs')
async def programs(filters: Annotated[DirectoryFilters, Depends()]):
    rows = await read_table('programs', {'select': f'{PROGRAM_FIELDS},organizations({ORGANIZATION_FIELDS})', 'status': 'eq.published', 'order': 'name.asc'})
    return filters.order([(row, rank) for row in rows if (rank := filters.rank(row, row.get('organizations') or {})) is not None])


@app.get('/api/programs/{program_id}')
async def program_detail(program_id: Annotated[int, ApiPath(gt=0, le=9223372036854775807)]):
    rows = await read_table('programs', {
        'select': f'{PROGRAM_FIELDS},organizations({ORGANIZATION_FIELDS})', 'id': f'eq.{program_id}', 'status': 'eq.published',
    })
    if not rows:
        raise HTTPException(404, 'Program not found.')
    return rows[0]


@app.get('/api/service-areas')
async def service_areas(state: Annotated[str, Query(pattern=r'^[A-Za-z]{2}$')]):
    areas = await read_table('program_service_areas', {'select': 'city', 'area_type': 'eq.local', 'state_code': f'eq.{state.upper()}', 'order': 'city.asc'})
    cities = {}
    for area in areas:
        city = area['city'].strip()
        cities.setdefault(city.casefold(), city)
    return sorted(cities.values(), key=str.casefold)


@app.get('/api/recent-programs')
async def recent_programs(ids: Annotated[str, Query(max_length=159, pattern=r'^[1-9]\d*(,[1-9]\d*){0,7}$')]):
    ordered_ids = list(dict.fromkeys(ids.split(',')))
    if any(int(program_id) > 9223372036854775807 for program_id in ordered_ids):
        raise HTTPException(422, 'Enter valid program IDs.')
    rows = await read_table('programs', {
        'select': 'id,name,organizations(name)', 'id': f'in.({",".join(ordered_ids)})', 'status': 'eq.published',
    })
    by_id = {str(row['id']): row for row in rows}
    return [by_id[program_id] for program_id in ordered_ids if program_id in by_id]

@app.get('/api/categories')
async def categories():
    return await read_table('service_categories', {'select': 'id,name,slug', 'order': 'name.asc'})


class ProfileUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)

    first_name: str = Field(min_length=1, max_length=80, pattern=r'^[^\x00-\x1f\x7f]+$')
    last_name: str = Field(min_length=1, max_length=80, pattern=r'^[^\x00-\x1f\x7f]+$')
    service_branch: Literal[
        'army', 'navy', 'air_force', 'marine_corps', 'coast_guard', 'space_force',
        'national_guard', 'reserve', 'other', 'prefer_not_to_say',
    ] | None
    preferred_state_code: str | None = Field(pattern=r'^[A-Z]{2}$')
    local_only: StrictBool
    nonprofit_only: StrictBool


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, error: RequestValidationError):
    if request.url.path.rstrip('/') == '/api/profile':
        return JSONResponse({'detail': 'Enter a first and last name and choose valid profile preferences.'}, status_code=422)
    if request.url.path.rstrip('/') in ('/api/assessment/draft', '/api/assessments'):
        return JSONResponse({'detail': 'Check your needs, location and preferences, then try again.'}, status_code=422)
    if request.url.path.rstrip('/') in ('/api/programs', '/api/organizations'):
        return JSONResponse({'detail': 'Choose valid directory filters or clear them and try again.'}, status_code=422)
    path = request.url.path.rstrip('/')
    if path.startswith(('/api/admin/', '/api/provider/')):
        location = [str(part).replace('_', ' ') for part in error.errors()[0]['loc'][1:]]
        field = ' / '.join(location) or 'record'
        return JSONResponse({'detail': f'Check the {field} field and try again.'}, status_code=422)
    if path.endswith('/report'):
        return JSONResponse({'detail': 'Choose one of the listed report reasons.'}, status_code=422)
    if path.startswith('/api/privacy/'):
        return JSONResponse({'detail': 'Enter DELETE MY DATA to confirm.'}, status_code=422)
    if path.startswith('/api/shared-') or path.endswith('/referral-access'):
        return JSONResponse({'detail': 'Choose a valid referral status or permission.'}, status_code=422)
    if path.startswith('/api/assessments/') and '/shares' in path:
        return JSONResponse({'detail': 'Enter a valid recipient email address or choose an existing share.'}, status_code=422)
    if path.startswith('/api/referrals'):
        return JSONResponse({'detail': 'Choose a valid program or referral status.'}, status_code=422)
    return await request_validation_exception_handler(request, error)


PROFILE_FIELDS = 'first_name,last_name,email,service_branch,preferred_state_code,local_only,nonprofit_only,account_role'
profile_bearer = HTTPBearer(auto_error=False)


def private_headers(credentials, subject):
    if not credentials:
        raise HTTPException(401, f'Sign in to access your {subject}.', headers={'WWW-Authenticate': 'Bearer'})

    url, key = supabase_config()
    return url, {'apikey': key, 'Authorization': f'Bearer {credentials.credentials}'}


def require_current_session(result):
    if result.status_code == 401:
        raise HTTPException(401, 'Your session has expired. Sign in again.', headers={'WWW-Authenticate': 'Bearer'})


async def verified_account(client, url, headers, subject):
    auth = await client.get(f'{url}/auth/v1/user', headers=headers)
    if auth.status_code == 403:
        raise HTTPException(401, 'Your session has expired. Sign in again.', headers={'WWW-Authenticate': 'Bearer'})
    require_current_session(auth)
    auth.raise_for_status()
    user = auth.json()
    user_id = UUID(user['id'])
    if not user.get('email') or not user.get('email_confirmed_at') or user.get('is_anonymous'):
        raise HTTPException(403, f'Verify your email to access your {subject}.')
    return user_id, user['email']


async def verified_user(client, url, headers, subject):
    user_id, _ = await verified_account(client, url, headers, subject)
    return user_id


async def access_profile(credentials, changes=None):
    url, headers = private_headers(credentials, 'profile')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'profile')
            profile_url = f'{url}/rest/v1/user_profiles'
            params = {'select': PROFILE_FIELDS, 'id': f'eq.{user_id}'}
            if changes is None:
                result = await client.get(profile_url, headers=headers, params=params)
            else:
                headers['Prefer'] = 'return=representation'
                result = await client.patch(profile_url, headers=headers, params=params, json=changes)
            require_current_session(result)
            result.raise_for_status()
            profiles = result.json()
            if not profiles:
                raise HTTPException(404, 'Your profile is unavailable. Contact the OneVet team if this continues.')
            if not isinstance(profiles, list) or not isinstance(profiles[0], dict):
                raise ValueError('Expected a profile row')
            return profiles[0]
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not access your profile. Please try again.') from None


@app.get('/api/profile')
async def get_profile(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    return await access_profile(credentials)


@app.patch('/api/profile')
async def update_profile(profile: ProfileUpdate, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    return await access_profile(credentials, profile.model_dump())


class AssessmentKey(BaseModel):
    model_config = ConfigDict(extra='forbid')

    draft_key: UUID


class AssessmentSubmission(AssessmentKey):
    revision: Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]


class AssessmentDraft(AssessmentKey):
    model_config = ConfigDict(str_strip_whitespace=True)

    category_ids: list[Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]] = Field(max_length=100)
    preferred_state_code: str | None = Field(pattern=r'^[A-Z]{2}$')
    preferred_city: str | None = Field(min_length=1, max_length=80, pattern=r'^[^\x00-\x1f\x7f]+$')
    local_only: StrictBool
    nonprofit_only: StrictBool
    step: Annotated[StrictInt, Field(ge=1, le=3)]


DRAFT_FIELDS = 'draft_key,category_ids,preferred_state_code,preferred_city,local_only,nonprofit_only,step'


def assessment_rows(result):
    require_current_session(result)
    result.raise_for_status()
    rows = result.json()
    if not isinstance(rows, list):
        raise ValueError('Expected assessment rows')
    return rows[0] if rows else None


@app.get('/api/assessment')
async def get_assessment(
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)],
    copy_from: Annotated[int | None, Query(ge=1, le=9223372036854775807)] = None,
):
    url, headers = private_headers(credentials, 'assessment')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'assessment')
            draft, latest = await gather(
                client.get(f'{url}/rest/v1/assessment_drafts', headers=headers, params={'select': DRAFT_FIELDS, 'user_id': f'eq.{user_id}'}),
                client.get(f'{url}/rest/v1/needs_assessments', headers=headers, params={
                    'select': 'id,created_at', 'user_id': f'eq.{user_id}', 'submission_key': 'not.is.null',
                    'order': 'created_at.desc,id.desc', 'limit': 1,
                }),
            )
            result = {'draft': assessment_rows(draft), 'latest': assessment_rows(latest)}
            if copy_from is not None:
                source = await client.get(f'{url}/rest/v1/needs_assessments', headers=headers, params={
                    'select': f'submission_key,{ASSESSMENT_PREFERENCES},assessment_needs(category_id)',
                    'user_id': f'eq.{user_id}', 'id': f'eq.{copy_from}',
                })
                result['source'] = assessment_rows(source)
                if result['source'] is None:
                    raise HTTPException(404, 'This assessment is unavailable to edit.')
                result['source']['use_profile_preferences'] = not result['source'].pop('submission_key')
            return result
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not load your assessment. Please try again.') from None


async def write_assessment(credentials, draft_key, *, answers=None, revision=None):
    url, headers = private_headers(credentials, 'assessment')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            await verified_user(client, url, headers, 'assessment')
            result = await client.post(f'{url}/rest/v1/rpc/write_assessment', headers=headers, json={
                'p_draft_key': str(draft_key), 'p_answers': answers, 'p_expected_revision': revision,
            })
            require_current_session(result)
            if result.is_error:
                code = result.json().get('code')
                if code in ('22023', '23503', '23514'):
                    raise HTTPException(422, 'Check that your categories and city are still listed. Select a state if you want local programs only.')
                if code == 'P0002':
                    raise HTTPException(404, 'This draft is unavailable. Reopen the assessment and try again.')
                if code == '23505':
                    raise HTTPException(409, 'The assessment changed. Reopen it to load the latest version.')
                if code == '42501':
                    raise HTTPException(403, 'Sign in again to save your assessment.')
            result.raise_for_status()
            saved = result.json()
            expected = {'draft_key', 'revision'} if answers is not None else {'id', 'created_at'}
            if not isinstance(saved, dict) or not expected <= saved.keys():
                raise ValueError('Expected assessment confirmation')
            return saved
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not save your assessment. Please try again.') from None


@app.put('/api/assessment/draft')
async def save_assessment_draft(draft: AssessmentDraft, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    if draft.preferred_city and not draft.preferred_state_code:
        raise HTTPException(422, 'Select a state or territory before choosing a city.')
    return await write_assessment(credentials, draft.draft_key, answers=draft.model_dump(exclude={'draft_key'}))


@app.post('/api/assessments')
async def submit_assessment(submission: AssessmentSubmission, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    return await write_assessment(credentials, submission.draft_key, revision=submission.revision)


ASSESSMENT_SUMMARY = f'id,user_id,created_at,recommendations_generated_at,{ASSESSMENT_NEEDS}'
ASSESSMENT_DETAILS = f'{ASSESSMENT_SUMMARY},submission_key,{ASSESSMENT_PREFERENCES}'
MATCH_FIELDS = f'program_id,reason_for_match,match_score,programs({PROGRAM_FIELDS},organizations({ORGANIZATION_FIELDS}))'
RECOMMENDATION_FIELDS = f'recommendations({MATCH_FIELDS})'
RANKING_FIELDS = (
    'id,name,status,organizations(organization_type),program_categories(service_categories(id)),'
    'program_service_areas(area_type,state_code,city)'
)


async def private_rows(client, url, headers, table, params):
    response = await client.get(f'{url}/rest/v1/{table}', headers=headers, params=params)
    require_current_session(response)
    response.raise_for_status()
    rows = response.json()
    if not isinstance(rows, list):
        raise ValueError('Expected database records')
    return rows


def assessment_summary(assessment, user_id):
    categories = [link['service_categories'] for link in assessment['assessment_needs'] if link.get('service_categories')]
    return {
        'id': assessment['id'], 'created_at': assessment['created_at'],
        'generated_at': assessment['recommendations_generated_at'],
        'owned': assessment['user_id'] == str(user_id),
        'needs': sorted(categories, key=lambda category: category['name'].casefold()),
    }


async def load_owned_assessment(client, url, headers, assessment_id, user_id, select):
    rows = await private_rows(client, url, headers, 'needs_assessments', {
        'select': select, 'id': f'eq.{assessment_id}', 'user_id': f'eq.{user_id}',
    })
    return rows[0] if rows else None


def shared_results_summary(share):
    return {'id': share['assessment_id'], 'shared_at': share['shared_at'], 'owned': False}


def recommendation_writer_headers():
    key = os.getenv('SUPABASE_RECOMMENDATION_WRITE_KEY', '').strip()
    if key.startswith('sb_secret_'):
        return {'apikey': key}
    if legacy_key_role(key) == 'service_role':
        return {'apikey': key, 'Authorization': f'Bearer {key}'}
    raise HTTPException(503, 'Recommendation generation is unavailable. Contact the OneVet team.')


async def generate_recommendations(client, url, headers, assessment, user_id):
    summary = assessment_summary(assessment, user_id)
    if not summary['owned']:
        raise HTTPException(403, 'Only the assessment owner can generate recommendations.')
    writer_headers = recommendation_writer_headers()
    preferences = assessment
    if not assessment['submission_key']:
        profiles = await private_rows(client, url, headers, 'user_profiles', {
            'select': 'preferred_state_code,local_only,nonprofit_only', 'id': f'eq.{user_id}',
        })
        if not profiles:
            raise HTTPException(404, 'Your profile is unavailable.')
        preferences = {**profiles[0], 'preferred_city': None}

    catalog = await read_table('programs', {'select': RANKING_FIELDS, 'status': 'eq.published', 'order': 'id.asc'})
    results = rank_programs(summary['needs'], preferences, catalog)
    response = await client.post(f'{url}/rest/v1/rpc/replace_recommendations', headers=writer_headers, json={
        'p_assessment_id': assessment['id'], 'p_owner_id': str(user_id), 'p_results': results,
    })
    if response.is_error and response.json().get('code') == 'P0002':
        raise HTTPException(404, 'This assessment is unavailable.')
    response.raise_for_status()


@app.get('/api/recommendations')
async def recommendation_history(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    url, headers = private_headers(credentials, 'recommendations')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'recommendations')
            assessments, drafts, shares = await gather(
                private_rows(client, url, headers, 'needs_assessments', {
                    'select': ASSESSMENT_SUMMARY, 'user_id': f'eq.{user_id}', 'order': 'created_at.desc,id.desc',
                }),
                private_rows(client, url, headers, 'assessment_drafts', {'select': 'step', 'user_id': f'eq.{user_id}'}),
                private_rows(client, url, headers, 'assessment_shares', {
                    'select': 'assessment_id,shared_at', 'recipient_user_id': f'eq.{user_id}', 'order': 'shared_at.desc,assessment_id.desc',
                }),
            )
            summaries = [assessment_summary(row, user_id) for row in assessments] + [shared_results_summary(row) for row in shares]
            return {'assessments': summaries, 'has_draft': bool(drafts)}
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not load your recommendation history. Please try again.') from None


async def visible_recommendations(client, url, headers, user_id, assessment_id, *, generate=False):
    details = ASSESSMENT_DETAILS if generate else f'{ASSESSMENT_SUMMARY},{RECOMMENDATION_FIELDS}'
    assessment = await load_owned_assessment(client, url, headers, assessment_id, user_id, details)
    if assessment:
        if generate:
            await generate_recommendations(client, url, headers, assessment, user_id)
            assessment = await load_owned_assessment(client, url, headers, assessment_id, user_id, f'{ASSESSMENT_SUMMARY},{RECOMMENDATION_FIELDS}')
            if not assessment:
                raise HTTPException(404, 'This assessment is unavailable.')
        summary = assessment_summary(assessment, user_id)
        matches = assessment['recommendations']
    else:
        shares = await private_rows(client, url, headers, 'assessment_shares', {
            'select': 'assessment_id,shared_at', 'assessment_id': f'eq.{assessment_id}', 'recipient_user_id': f'eq.{user_id}',
        })
        if not shares:
            raise HTTPException(404, 'This assessment is unavailable.')
        if generate:
            raise HTTPException(403, 'Only the assessment owner can generate recommendations.')
        summary = shared_results_summary(shares[0])
        matches = await private_rows(client, url, headers, 'recommendations', {'select': MATCH_FIELDS, 'assessment_id': f'eq.{assessment_id}'})

    matches = [row for row in matches if row.get('programs')]
    matches.sort(key=lambda row: (
        -(row['match_score'] if row['match_score'] is not None else -1),
        row['programs']['name'].casefold(), row['program_id'],
    ))
    return {'assessment': summary, 'recommendations': matches}


async def access_recommendations(credentials, assessment_id, *, generate=False):
    url, headers = private_headers(credentials, 'recommendations')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'recommendations')
            return await visible_recommendations(client, url, headers, user_id, assessment_id, generate=generate)
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        action = 'save' if generate else 'load'
        raise HTTPException(502, f'Could not {action} recommendations. Please try again.') from None


@app.get('/api/assessments/{assessment_id}/recommendations')
async def get_recommendations(
    assessment_id: Annotated[int, ApiPath(gt=0, le=9223372036854775807)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)],
):
    return await access_recommendations(credentials, assessment_id)


@app.post('/api/assessments/{assessment_id}/recommendations')
async def update_recommendations(
    assessment_id: Annotated[int, ApiPath(gt=0, le=9223372036854775807)],
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)],
):
    return await access_recommendations(credentials, assessment_id, generate=True)


async def veteran_records(credentials, table, select, order):
    url, headers = private_headers(credentials, 'portal records')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'portal records')
            return await private_rows(client, url, headers, table, {
                'select': select, 'order': order, 'user_id': f'eq.{user_id}',
            })
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not load your portal records. Please try again.') from None


@app.get('/api/saved-programs')
async def get_saved_programs(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    return await veteran_records(credentials, 'saved_programs', SAVED_FIELDS, 'saved_at.desc,program_id.asc')


@app.get('/api/referrals')
async def get_referrals(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]):
    return await veteran_records(credentials, 'referrals', REFERRAL_FIELDS, 'updated_at.desc,id.desc')


RecordPath = Annotated[int, ApiPath(gt=0, le=9223372036854775807)]
RecordId = Annotated[StrictInt, Field(gt=0, le=9223372036854775807)]
VeteranCredentials = Annotated[HTTPAuthorizationCredentials | None, Depends(profile_bearer)]
SAVED_FIELDS = 'program_id,saved_at,programs(id,name,organizations(name))'
REFERRAL_FIELDS = (
    'id,program_id,status,updated_at,programs(id,name,website_url,application_url,organizations(id,name),'
    'program_categories(service_categories(id,name,slug))),organization_referral_shares(organization_id),'
    f'needs_assessments({ASSESSMENT_NEEDS})'
)


class SupportPlanProgram(BaseModel):
    model_config = ConfigDict(extra='forbid')
    assessment_id: RecordId
    program_id: RecordId


class ReferralStatusUpdate(BaseModel):
    model_config = ConfigDict(extra='forbid')
    status: Literal['planned', 'contacted', 'applied', 'completed', 'cancelled']


class ShareRecipient(BaseModel):
    model_config = ConfigDict(extra='forbid', str_strip_whitespace=True)
    email: str = Field(max_length=254, pattern=r'^[^\s@\x00-\x1f]+@[^\s@\x00-\x1f]+\.[^\s@\x00-\x1f]+$')


async def change_saved_program(credentials, program_id, *, save):
    url, headers = private_headers(credentials, 'saved programs')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'saved programs')
            filters = {'user_id': f'eq.{user_id}', 'program_id': f'eq.{program_id}'}
            if save:
                result = await client.post(f'{url}/rest/v1/saved_programs',
                                           headers={**headers, 'Prefer': 'resolution=ignore-duplicates,return=minimal'},
                                           params={'on_conflict': 'user_id,program_id'}, json={'user_id': str(user_id), 'program_id': program_id})
                if result.status_code in (403, 404) or (result.status_code == 409 and result.json().get('code') == '23503'):
                    raise HTTPException(404, 'This published program is unavailable to save.')
                require_current_session(result)
                result.raise_for_status()
                rows = await private_rows(client, url, headers, 'saved_programs', {'select': SAVED_FIELDS, **filters})
                return {'saved': bool(rows), 'record': rows[0] if rows else None}

            result = await client.delete(f'{url}/rest/v1/saved_programs', headers=headers, params=filters)
            require_current_session(result)
            result.raise_for_status()
            return {'saved': False, 'record': None}
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not update your saved programs. Please try again.') from None


@app.put('/api/saved-programs/{program_id}')
async def save_program(program_id: RecordPath, credentials: VeteranCredentials):
    return await change_saved_program(credentials, program_id, save=True)


@app.delete('/api/saved-programs/{program_id}')
async def unsave_program(program_id: RecordPath, credentials: VeteranCredentials):
    return await change_saved_program(credentials, program_id, save=False)


async def portal_action(credentials, subject, function, payload, *, unavailable, invalid,
                        forbidden='Sign in again to continue.'):
    url, headers = private_headers(credentials, subject)
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            await verified_user(client, url, headers, subject)
            result = await client.post(f'{url}/rest/v1/rpc/{function}', headers=headers, json=payload)
            require_current_session(result)
            if result.is_error:
                code = result.json().get('code')
                if code == 'P0002':
                    raise HTTPException(404, unavailable)
                if code in ('22023', '22P02', '23502', '23503', '23514'):
                    raise HTTPException(422, invalid)
                if code == '23505':
                    raise HTTPException(409, 'A record with the same name or identifier already exists.')
                if code == '42501':
                    raise HTTPException(403, forbidden)
            result.raise_for_status()
            return result.json()
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, f'Could not update your {subject}. Please try again.') from None


@app.post('/api/referrals')
async def add_support_plan_program(program: SupportPlanProgram, credentials: VeteranCredentials):
    return await portal_action(credentials, 'support plan', 'add_support_plan_program', {
        'p_assessment_id': program.assessment_id, 'p_program_id': program.program_id,
    }, unavailable='Choose a published program from your own recommendations.', invalid='Choose a valid recommended program.')


@app.patch('/api/referrals/{referral_id}')
async def update_referral_status(referral_id: RecordPath, update: ReferralStatusUpdate, credentials: VeteranCredentials):
    url, headers = private_headers(credentials, 'support plan')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id = await verified_user(client, url, headers, 'support plan')
            result = await client.patch(f'{url}/rest/v1/referrals', headers={**headers, 'Prefer': 'return=representation'},
                                        params={'id': f'eq.{referral_id}', 'user_id': f'eq.{user_id}', 'select': 'id,status,updated_at'},
                                        json={'status': update.status})
            row = assessment_rows(result)
            if not row:
                raise HTTPException(404, 'This support-plan item is unavailable.')
            return row
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not update referral progress. Please try again.') from None


async def recommendation_shares(credentials, assessment_id, *, email=None, revoke=None):
    return await portal_action(credentials, 'recommendation shares', 'manage_recommendation_shares', {
        'p_assessment_id': assessment_id, 'p_email': email, 'p_revoke_recipient': str(revoke) if revoke else None,
    }, unavailable='This assessment is unavailable for sharing.',
        invalid='Generate recommendations, then enter the verified email of another registered case manager or caregiver.')


@app.get('/api/assessments/{assessment_id}/shares')
async def list_shares(assessment_id: RecordPath, credentials: VeteranCredentials):
    return await recommendation_shares(credentials, assessment_id)


@app.post('/api/assessments/{assessment_id}/shares')
async def share_recommendations(assessment_id: RecordPath, recipient: ShareRecipient, credentials: VeteranCredentials):
    return await recommendation_shares(credentials, assessment_id, email=recipient.email)


@app.delete('/api/assessments/{assessment_id}/shares/{recipient_id}')
async def revoke_share(assessment_id: RecordPath, recipient_id: UUID, credentials: VeteranCredentials):
    return await recommendation_shares(credentials, assessment_id, revoke=recipient_id)


async def referral_access(credentials, assessment_id, recipient=None, access=None):
    return await portal_action(credentials, 'referral sharing', 'manage_referral_access', {
        'p_assessment_id': assessment_id, 'p_recipient': str(recipient) if recipient else None, 'p_access': access,
    }, unavailable='No eligible share was found for this assessment.',
        invalid='Choose a valid referral permission.')


@app.get('/api/assessments/{assessment_id}/referral-access')
async def list_referral_access(assessment_id: RecordPath, credentials: VeteranCredentials):
    return await referral_access(credentials, assessment_id)


@app.put('/api/assessments/{assessment_id}/referral-access/{recipient_id}')
async def change_referral_access(assessment_id: RecordPath, recipient_id: UUID,
                                 update: administration.ReferralConsentInput, credentials: VeteranCredentials):
    return await referral_access(credentials, assessment_id, recipient_id, update.access)


@app.put('/api/referrals/{referral_id}/organization-share')
async def share_referral_with_organization(referral_id: RecordPath, update: administration.OrganizationReferralInput,
                                           credentials: VeteranCredentials):
    return await portal_action(credentials, 'organization share', 'share_referral_with_organization', {
        'p_referral_id': referral_id, 'p_share': update.shared, 'p_organization_id': update.organization_id,
    }, unavailable='This item cannot be shared with that organization. Refresh your support plan and try again.',
        invalid='Choose whether to share this item.')


async def shared_progress(credentials, assessment_id, referral_id=None, status=None):
    return await portal_action(credentials, 'shared support plan', 'shared_referral_progress', {
        'p_assessment_id': assessment_id, 'p_referral_id': referral_id, 'p_status': status,
    }, unavailable='No support-plan progress is shared for this assessment.',
        invalid='Choose a valid referral status.', forbidden='You do not have permission to update this progress.')


@app.get('/api/shared-referrals/{assessment_id}')
async def list_shared_progress(assessment_id: RecordPath, credentials: VeteranCredentials):
    return await shared_progress(credentials, assessment_id)


@app.patch('/api/shared-referrals/{assessment_id}/{referral_id}')
async def update_shared_progress(assessment_id: RecordPath, referral_id: RecordPath,
                                 update: ReferralStatusUpdate, credentials: VeteranCredentials):
    return await shared_progress(credentials, assessment_id, referral_id, update.status)


@app.post('/api/programs/{program_id}/report')
async def report_program(program_id: RecordPath, report: administration.ProgramReportInput, credentials: VeteranCredentials):
    return await portal_action(credentials, 'program report', 'submit_program_report', {
        'p_program_id': program_id, 'p_reason': report.reason,
    }, unavailable='This program is no longer available for reporting.', invalid='Choose one of the listed report reasons.')


@app.post('/api/privacy/delete-data')
async def delete_private_data(data: administration.DeletePrivateDataInput, credentials: VeteranCredentials):
    return await portal_action(credentials, 'private data', 'delete_private_data', {
        'p_confirmation': data.confirmation,
    }, unavailable='Your profile is unavailable.', invalid='Enter DELETE MY DATA to confirm.')


async def admin_read(credentials, collection, record_id=None):
    return await portal_action(credentials, 'administration', 'admin_records', {
        'p_collection': collection, 'p_id': record_id,
    }, unavailable='This administrative record was not found.', invalid='Choose a valid record.',
        forbidden='Administrator access is required.')


async def admin_write(credentials, action, data=None, record_id=None):
    return await portal_action(credentials, 'administration', 'admin_write', {
        'p_action': action, 'p_id': record_id, 'p_data': data.model_dump(mode='json') if data else {},
    }, unavailable='This record is unavailable or protected from this change.',
        invalid='Check the record fields and any linked records, then try again.',
        forbidden='Administrator access is required.')


@app.get('/api/admin/{collection}')
async def admin_collection(collection: Literal['organizations', 'programs', 'categories', 'accounts', 'reports'],
                           credentials: VeteranCredentials):
    return await admin_read(credentials, collection)


@app.get('/api/admin/programs/{program_id}')
async def admin_program(program_id: RecordPath, credentials: VeteranCredentials):
    return await admin_read(credentials, 'programs', program_id)


@app.post('/api/admin/organizations')
async def admin_create_organization(data: administration.OrganizationInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_organization', data)


@app.put('/api/admin/organizations/{record_id}')
async def admin_edit_organization(record_id: RecordPath, data: administration.OrganizationInput,
                                  credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_organization', data, record_id)


@app.post('/api/admin/categories')
async def admin_create_category(data: administration.CategoryInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_category', data)


@app.put('/api/admin/categories/{record_id}')
async def admin_edit_category(record_id: RecordPath, data: administration.CategoryInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_category', data, record_id)


@app.post('/api/admin/programs')
async def admin_create_program(data: administration.ProgramInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_program', data)


@app.put('/api/admin/programs/{record_id}')
async def admin_edit_program(record_id: RecordPath, data: administration.ProgramInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'save_program', data, record_id)


@app.put('/api/admin/programs/{record_id}/status')
async def admin_program_status(record_id: RecordPath, data: administration.ProgramStatusInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'program_status', data, record_id)


@app.put('/api/admin/accounts')
async def admin_account(data: administration.AccountInput, credentials: VeteranCredentials):
    return await admin_write(credentials, 'account', data)


@app.put('/api/admin/reports/{record_id}/resolve')
async def admin_resolve_report(record_id: RecordPath, credentials: VeteranCredentials):
    return await admin_write(credentials, 'resolve_report', record_id=record_id)


async def provider_portal(credentials, action, record_id=None, data=None):
    return await portal_action(credentials, 'organization portal', 'provider_portal', {
        'p_action': action, 'p_program_id': record_id, 'p_data': data.model_dump(mode='json') if data else {},
    }, unavailable='This listing is unavailable to your organization.', invalid='Check the program fields and try again.',
        forbidden='An active organization membership is required.')


@app.get('/api/provider/{collection}')
async def get_provider_portal(collection: Literal['programs', 'referrals'], credentials: VeteranCredentials):
    return await provider_portal(credentials, collection)


@app.post('/api/provider/programs')
async def provider_create_program(data: administration.ProviderProgramInput, credentials: VeteranCredentials):
    return await provider_portal(credentials, 'save_program', data=data)


@app.put('/api/provider/programs/{program_id}')
async def provider_update_program(program_id: RecordPath, data: administration.ProviderProgramInput, credentials: VeteranCredentials):
    return await provider_portal(credentials, 'save_program', program_id, data)


async def recommendation_export(credentials, assessment_id):
    url, headers = private_headers(credentials, 'recommendations')
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            user_id, email = await verified_account(client, url, headers, 'recommendations')
            result = await visible_recommendations(client, url, headers, user_id, assessment_id)
            assessment = result['assessment']
            if assessment['owned'] and not assessment['generated_at']:
                raise HTTPException(409, 'Generate recommendations first.')
            return format_recommendations(result['recommendations']), email
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError):
        raise HTTPException(502, 'Could not prepare your recommendations. Please try again.') from None


@app.get('/api/assessments/{assessment_id}/recommendations/export')
async def export_results(assessment_id: RecordPath, credentials: VeteranCredentials):
    content, _ = await recommendation_export(credentials, assessment_id)
    return {'filename': f'onevet-recommendations-{assessment_id}.txt', 'content': content}


@app.post('/api/assessments/{assessment_id}/recommendations/email', status_code=202)
async def email_results(assessment_id: RecordPath, credentials: VeteranCredentials):
    content, email = await recommendation_export(credentials, assessment_id)
    try:
        await email_recommendations(email, content)
    except EmailUnavailable:
        raise HTTPException(503, 'Email delivery is not configured. You can download or print the results.') from None
    except EmailDeliveryError:
        raise HTTPException(502, 'The mail service did not confirm acceptance. You can download or print the results.') from None
    return {'status': 'queued'}
