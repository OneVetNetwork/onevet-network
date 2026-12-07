"""Ranking rules and recommendation API integration against isolated data."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import main
from backend.recommendations import rank_programs

NEEDS = [{'id': 1, 'name': 'Housing'}, {'id': 2, 'name': 'Employment'}, {'id': 3, 'name': 'Legal Assistance'}]
PREFERENCES = {'preferred_state_code': 'CA', 'preferred_city': 'Oakland', 'local_only': False, 'nonprofit_only': False}
NATIONAL = {'area_type': 'nationwide', 'state_code': None, 'city': None}
STATEWIDE = {'area_type': 'statewide', 'state_code': 'CA', 'city': None}
OAKLAND = {'area_type': 'local', 'state_code': 'CA', 'city': 'Oakland'}
SAN_DIEGO = {'area_type': 'local', 'state_code': 'CA', 'city': 'San Diego'}
OREGON = {'area_type': 'statewide', 'state_code': 'OR', 'city': None}
CLIENT = httpx.AsyncClient


def program(identifier, name, categories, areas, organization_type='nonprofit', status='published'):
    return {'id': identifier, 'name': name, 'status': status, 'delivery_mode': 'online',
            'program_categories': [{'service_categories': {'id': category}} for category in categories],
            'program_service_areas': areas, 'organizations': {'id': 1, 'name': 'Provider', 'organization_type': organization_type}}


class RankingTests(unittest.TestCase):
    def test_multiple_needs_and_category_matches(self):
        rows = [program(1, 'Housing hotline', [1], [NATIONAL]), program(2, 'Career service', [2], [STATEWIDE]),
                program(3, 'Legal clinic', [3], [OAKLAND]), program(4, 'All needs', [1, 2, 3], [STATEWIDE]),
                program(5, 'Unrelated', [4], [NATIONAL])]
        ranked = rank_programs(NEEDS, PREFERENCES, rows)
        self.assertEqual([row['program_id'] for row in ranked], [4, 2, 3, 1])
        self.assertEqual(ranked[0]['match_score'], 100)
        self.assertIn('Employment, Housing, Legal Assistance', ranked[0]['reason_for_match'])

    def test_geography_excludes_incompatible_listings_even_when_online(self):
        rows = [program(1, 'Different city', [1], [SAN_DIEGO]), program(2, 'Different state', [1], [OREGON]),
                program(3, 'Local clinic', [1], [OAKLAND]), program(4, 'Statewide clinic', [1], [STATEWIDE]),
                program(5, 'Federal program', [1], [NATIONAL])]
        ranked = rank_programs(NEEDS[:1], {**PREFERENCES, 'preferred_city': 'oAkLaNd '}, rows)
        self.assertEqual([row['program_id'] for row in ranked], [3, 4, 5])
        self.assertIn('Oakland, CA', ranked[0]['reason_for_match'])

    def test_unknown_coverage_and_eligibility_do_not_imply_qualification(self):
        unknown = program(1, 'Unknown location', [1], [])
        unknown['eligibility_notes'] = 'Restrictive provider rule'
        known = program(2, 'Documented location', [1], [NATIONAL])
        ranked = rank_programs(NEEDS[:1], PREFERENCES, [unknown, known])
        self.assertEqual([row['match_score'] for row in ranked], [95, 70])
        self.assertIn('coverage is not listed', ranked[1]['reason_for_match'])
        self.assertNotIn(unknown['eligibility_notes'], ranked[1]['reason_for_match'])
        self.assertEqual(rank_programs(NEEDS[:1], {**PREFERENCES, 'preferred_state_code': None}, [known])[0]['match_score'], 85)

    def test_local_and_nonprofit_preferences_are_strict(self):
        rows = [program(1, 'Local nonprofit', [1], [OAKLAND]), program(2, 'Other city', [1], [SAN_DIEGO]),
                program(3, 'Government office', [1], [OAKLAND], 'government'), program(4, 'Statewide', [1], [STATEWIDE]),
                program(5, 'National', [1], [NATIONAL]), program(6, 'Unknown', [1], []),
                program(7, 'Unpublished', [1], [OAKLAND], status='draft')]
        preferences = {**PREFERENCES, 'local_only': True, 'nonprofit_only': True}
        self.assertEqual([row['program_id'] for row in rank_programs(NEEDS, preferences, rows)], [1])
        self.assertEqual([row['program_id'] for row in rank_programs(NEEDS, {**preferences, 'preferred_city': None}, rows)], [1, 2])
        self.assertEqual(rank_programs(NEEDS, {**preferences, 'preferred_state_code': None}, rows), [])

    def test_empty_assessment_and_no_matches(self):
        rows = [program(1, 'Unrelated', [4], [OAKLAND])]
        self.assertEqual(rank_programs([], PREFERENCES, rows), [])
        self.assertEqual(rank_programs(NEEDS, PREFERENCES, rows), [])

    def test_deterministic_ties_use_casefolded_name_and_id(self):
        rows = [program(3, 'same', [1, 1], [OAKLAND]), program(2, 'SAME', [1], [OAKLAND]), program(1, 'Zeta', [1], [OAKLAND])]
        forward = rank_programs(NEEDS, PREFERENCES, rows)
        self.assertEqual([row['program_id'] for row in forward], [2, 3, 1])
        self.assertEqual(forward, rank_programs(list(reversed(NEEDS)), PREFERENCES, reversed(rows)))


class RecommendationApiTests(unittest.TestCase):
    owner = '10000000-0000-4000-8000-000000000001'
    recipient = '10000000-0000-4000-8000-000000000002'
    outsider = '10000000-0000-4000-8000-000000000003'
    generated_at = '2026-12-04T22:00:00Z'

    def setUp(self):
        env = patch.dict(os.environ, {
            'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_PUBLISHABLE_KEY': 'sb_publishable_fixture',
            'SUPABASE_RECOMMENDATION_WRITE_KEY': 'sb_secret_server_fixture',
        })
        env.start()
        self.addCleanup(env.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.generated = []
        self.writes = 0
        self.catalog = [program(10, 'Housing and jobs', [1, 2], [OAKLAND]), program(11, 'Legal program', [3], [NATIONAL])]
        self.assessment = {'id': 4, 'user_id': self.owner, 'created_at': self.generated_at, 'recommendations_generated_at': None,
                           'submission_key': 'complete', **PREFERENCES,
                           'assessment_needs': [{'service_categories': need} for need in NEEDS]}

    def upstream(self, request):
        path = request.url.path
        token = request.headers.get('authorization', '').removeprefix('Bearer ')
        if path == '/auth/v1/user':
            return httpx.Response(200, json={'id': token, 'email': 'casey@example.test', 'email_confirmed_at': self.generated_at})
        if path.endswith('/needs_assessments'):
            self.assertEqual(request.headers['apikey'], 'sb_publishable_fixture')
            if token == self.outsider or (token != self.owner and 'user_id' in request.url.params):
                return httpx.Response(200, json=[])
            summaries = [{**self.assessment, 'recommendations': self.generated}]
            return httpx.Response(200, json=summaries)
        if path.endswith('/assessment_shares'):
            self.assertEqual(request.url.params['recipient_user_id'], f'eq.{token}')
            rows = [{'assessment_id': 4, 'shared_at': self.generated_at}] if token == self.recipient else []
            return httpx.Response(200, json=rows)
        if path.endswith('/recommendations'):
            self.assertEqual(token, self.recipient)
            self.assertEqual(request.url.params['assessment_id'], 'eq.4')
            return httpx.Response(200, json=self.generated)
        if path.endswith('/programs'):
            self.assertEqual(request.headers['apikey'], 'sb_publishable_fixture')
            self.assertNotIn('authorization', request.headers)
            self.assertEqual(request.url.params['status'], 'eq.published')
            return httpx.Response(200, json=self.catalog)
        if path.endswith('/replace_recommendations'):
            self.assertEqual(request.method, 'POST')
            self.assertEqual(request.headers['apikey'], 'sb_secret_server_fixture')
            self.assertNotIn('authorization', request.headers)
            payload = json.loads(request.content)
            self.assertEqual(payload['p_owner_id'], self.owner)
            self.assertEqual(payload['p_assessment_id'], self.assessment['id'])
            programs = {entry['id']: entry for entry in self.catalog}
            self.generated = [{**entry, 'programs': programs[entry['program_id']]} for entry in payload['p_results']]
            self.assessment['recommendations_generated_at'] = self.generated_at
            self.writes += 1
            return httpx.Response(204)
        if path.endswith('/user_profiles'):
            self.assertEqual(request.url.params['id'], f'eq.{self.owner}')
            return httpx.Response(200, json=[{'preferred_state_code': 'CA', 'local_only': True, 'nonprofit_only': True}])
        if path.endswith(('/assessment_drafts', '/saved_programs', '/referrals')):
            self.assertEqual(request.url.params['user_id'], f'eq.{token}')
            return httpx.Response(200, json=[])
        self.fail(f'Unexpected request to {path}')

    def request(self, method, path='/api/assessments/4/recommendations', user=None, **kwargs):
        transport = httpx.MockTransport(self.upstream)
        with patch.object(main.httpx, 'AsyncClient', side_effect=lambda **options: CLIENT(transport=transport, **options)):
            return self.client.request(method, path, headers={'Authorization': f'Bearer {user or self.owner}'}, **kwargs)

    def test_generation_resolves_needs_and_saves_one_atomic_payload(self):
        baseline = self.request('GET')
        self.assertEqual(baseline.headers['cache-control'], 'private, no-store')
        self.assertIsNone(baseline.json()['assessment']['generated_at'])
        first = self.request('POST', json={'p_results': [{'program_id': 99, 'match_score': 100}]})
        self.assertEqual(first.status_code, 200, first.text)
        self.assertEqual([row['program_id'] for row in first.json()['recommendations']], [10, 11])
        self.assertEqual(first.json(), self.request('POST').json())
        self.assertEqual(len(self.generated), 2)
        self.assertEqual(self.writes, 2)

    def test_authorized_recipient_can_read_but_only_owner_can_generate(self):
        self.assertEqual(self.request('POST').status_code, 200)
        shared = self.request('GET', user=self.recipient).json()
        self.assertEqual(shared['assessment'], {'id': 4, 'shared_at': self.generated_at, 'owned': False})
        self.assertEqual(len(shared['recommendations']), 2)
        self.assertEqual(self.request('POST', user=self.recipient).status_code, 403)
        self.assertEqual(self.request('GET', user=self.outsider).status_code, 404)
        self.assertEqual(self.request('POST', user=self.outsider).status_code, 404)
        self.assertEqual(self.client.get('/api/assessments/4/recommendations').status_code, 401)
        self.assertEqual(self.writes, 1)

    def test_old_assessments_use_profile_preferences(self):
        self.assessment['submission_key'] = None
        response = self.request('POST')
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([row['program_id'] for row in response.json()['recommendations']], [10])

    def test_empty_generation_and_missing_writer_configuration(self):
        self.catalog = []
        response = self.request('POST')
        self.assertEqual(response.json()['recommendations'], [])
        self.assertIsNotNone(response.json()['assessment']['generated_at'])
        for invalid in ('', 'sb_publishable_example'):
            with patch.dict(os.environ, {'SUPABASE_RECOMMENDATION_WRITE_KEY': invalid}):
                self.assertEqual(self.request('POST').status_code, 503)
        self.assertEqual(self.writes, 1)

    def test_history_and_saved_or_referral_lists(self):
        response = self.request('GET', '/api/recommendations')
        self.assertEqual(response.json()['assessments'][0]['needs'], [NEEDS[1], NEEDS[0], NEEDS[2]])
        self.assertEqual(response.headers['cache-control'], 'private, no-store')
        for path in ('/api/saved-programs', '/api/referrals'):
            self.assertEqual(self.request('GET', path).json(), [])
            self.assertEqual(self.client.get(path).status_code, 401)

    def test_copying_an_assessment_uses_only_the_verified_owner(self):
        self.assertEqual(self.request('GET', '/api/assessment?copy_from=4', user=self.recipient).status_code, 404)
        self.assertEqual(self.request('GET', '/api/assessment?copy_from=0').status_code, 422)


if __name__ == '__main__':
    unittest.main()
