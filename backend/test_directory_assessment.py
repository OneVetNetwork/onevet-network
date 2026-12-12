"""Directory and assessment API checks with isolated Supabase fixtures."""
import json
import os
import unittest
from unittest.mock import AsyncMock, patch

import httpx
from fastapi.testclient import TestClient

from backend import main

REAL_ASYNC_CLIENT = httpx.AsyncClient
CATEGORY = {'service_categories': {'id': 2, 'name': 'Housing', 'slug': 'housing'}}
PROVIDER = {'id': 1, 'name': 'Veteran Center', 'organization_type': 'nonprofit'}
NATIONWIDE = {'area_type': 'nationwide', 'state_code': None, 'city': None}
CALIFORNIA = {'area_type': 'statewide', 'state_code': 'CA', 'city': None}
OAKLAND = {'area_type': 'local', 'state_code': 'CA', 'city': 'Oakland'}
SAN_DIEGO = {'area_type': 'local', 'state_code': 'CA', 'city': 'San Diego'}
ARIZONA = {'area_type': 'statewide', 'state_code': 'AZ', 'city': None}


def program(identifier, name, areas, **fields):
    return {
        'id': identifier, 'name': name, 'description': 'Housing and rental assistance', 'delivery_mode': 'online',
        'program_service_areas': areas, 'program_categories': [CATEGORY], 'organizations': PROVIDER,
        'last_verified_at': '2026-12-01T00:00:00Z',
        'eligibility_criteria': [{'criterion_description': 'Contact our office about military status.', 'source_url': 'https://example.test/criteria'}],
        **fields,
    }


class DirectoryTests(unittest.TestCase):
    def setUp(self):
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def test_combined_location_type_delivery_category_and_eligibility_filters(self):
        records = [
            program(1, 'National housing', [NATIONWIDE]), program(2, 'California housing', [CALIFORNIA]),
            program(3, 'Oakland housing', [OAKLAND]), program(4, 'San Diego housing', [SAN_DIEGO]),
            program(5, 'Arizona housing', [ARIZONA]), program(6, 'Location unknown', []),
            program(7, 'In-person housing', [OAKLAND], delivery_mode='in_person'),
            program(8, 'Unverified housing', [OAKLAND], last_verified_at=None),
            program(9, 'Government housing', [OAKLAND], organizations={**PROVIDER, 'organization_type': 'government'}),
            program(10, 'No source listed', [OAKLAND], eligibility_criteria=[{'criterion_description': 'Requirement', 'source_url': None}]),
            program(11, 'Outside Oakland', [CALIFORNIA, {'area_type': 'local', 'state_code': 'AZ', 'city': 'Oakland'}]),
            program(12, 'Unrelated category', [OAKLAND], program_categories=[]),
        ]
        filters = {'q': 'housing', 'category': 'housing', 'state': 'ca', 'city': 'oAkLaNd',
                   'organization_type': 'nonprofit', 'delivery_mode': 'online', 'eligibility_documented': 'true', 'sort': 'alphabetical'}
        with patch.object(main, 'read_table', AsyncMock(return_value=records)):
            response = self.client.get('/api/programs', params=filters)
            self.assertEqual(response.status_code, 200)
            self.assertEqual([p['id'] for p in response.json()], [2, 1, 3, 11])
            result = self.client.get('/api/programs', params={**filters, 'area_type': 'local'})
            self.assertEqual([p['id'] for p in result.json()], [3])
            result = self.client.get('/api/programs', params={'area_type': 'unknown'})
            self.assertEqual([p['id'] for p in result.json()], [6])
            self.assertEqual(self.client.get('/api/programs', params={'area_type': 'unknown', 'state': 'CA'}).json(), [])

    def test_relevance_and_alphabetical_ordering_by_program_and_organization(self):
        general = program(1, 'A place to start', [OAKLAND])
        exact = program(2, 'Housing', [OAKLAND])
        groups = [{**PROVIDER, 'name': 'A Center', 'programs': [general]},
                  {**PROVIDER, 'id': 2, 'name': 'Z Center', 'programs': [exact]}]
        for path, rows in [('/api/programs', [general, exact]), ('/api/organizations', groups)]:
            with self.subTest(path=path), patch.object(main, 'read_table', AsyncMock(return_value=rows)):
                self.assertEqual([p['id'] for p in self.client.get(path, params={'q': 'housing'}).json()], [2, 1])
                self.assertEqual([p['id'] for p in self.client.get(path, params={'q': 'housing', 'sort': 'alphabetical'}).json()], [1, 2])

    def test_organization_filter_keeps_only_matching_programs(self):
        record = {**PROVIDER, 'programs': [program(1, 'Oakland housing', [OAKLAND]), program(2, 'Unknown area', [])]}
        with patch.object(main, 'read_table', AsyncMock(return_value=[record])) as query:
            result = self.client.get('/api/organizations?state=CA&city=Oakland&organization_type=nonprofit')
            self.assertEqual([p['id'] for p in result.json()[0]['programs']], [1])
            self.assertEqual(query.call_args.args[1]['organization_type'], 'eq.nonprofit')

    def test_city_choices_and_published_program_detail(self):
        with patch.object(main, 'read_table', AsyncMock(return_value=[{'city': 'Oakland'}, {'city': 'oakland '}, {'city': 'San Diego'}])):
            self.assertEqual(self.client.get('/api/service-areas?state=ca').json(), ['Oakland', 'San Diego'])
        with patch.object(main, 'read_table', AsyncMock(return_value=[program(1, 'Housing', [OAKLAND])])) as query:
            self.assertEqual(self.client.get('/api/programs/1').json()['name'], 'Housing')
            self.assertEqual(query.call_args.args[1]['status'], 'eq.published')
        with patch.object(main, 'read_table', AsyncMock(return_value=[])):
            self.assertEqual(self.client.get('/api/programs/1').status_code, 404)

    def test_invalid_directory_filters_are_rejected(self):
        for query in ('state=California', 'city=Oakland', 'area_type=regional', 'delivery_mode=walk-in',
                      'organization_type=agency', 'sort=latest', 'eligibility_documented=maybe'):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(f'/api/programs?{query}').status_code, 422)


class AssessmentTests(unittest.TestCase):
    user_id = '9c1ca51a-f90b-4c7a-9203-64324bc99785'
    draft_key = '22c2a791-026d-4c73-8848-1ae27923aeec'
    auth = {'Authorization': 'Bearer example-user-token'}
    answers = {'category_ids': [2, 6], 'preferred_state_code': 'CA', 'preferred_city': 'Oakland',
               'local_only': True, 'nonprofit_only': False, 'step': 3}

    def setUp(self):
        environment = patch.dict(os.environ, {'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_PUBLISHABLE_KEY': 'sb_publishable_test'})
        environment.start()
        self.addCleanup(environment.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)

    def upstream(self, handler, method, path, **kwargs):
        def supabase(request):
            self.assertEqual(request.headers['Authorization'], self.auth['Authorization'])
            self.assertEqual(request.headers['apikey'], 'sb_publishable_test')
            if request.url.path == '/auth/v1/user':
                return httpx.Response(200, json={'id': self.user_id, 'email': 'casey@example.test', 'email_confirmed_at': '2026-12-04T00:00:00Z'})
            return handler(request)

        transport = httpx.MockTransport(supabase)
        with patch.object(main.httpx, 'AsyncClient', side_effect=lambda **options: REAL_ASYNC_CLIENT(transport=transport, **options)):
            return self.client.request(method, path, headers=self.auth, **kwargs)

    def test_assessment_reads_use_the_verified_owner(self):
        def get_row(request):
            self.assertEqual(request.url.params['user_id'], f'eq.{self.user_id}')
            if request.url.path.endswith('/assessment_drafts'):
                return httpx.Response(200, json=[{**self.answers, 'draft_key': self.draft_key}])
            self.assertTrue(request.url.path.endswith('/needs_assessments'))
            return httpx.Response(200, json=[])

        result = self.upstream(get_row, 'GET', '/api/assessment?user_id=different-user')
        self.assertEqual(result.json()['draft']['category_ids'], [2, 6])
        self.assertEqual(result.headers['cache-control'], 'private, no-store')

    def test_draft_and_submit_use_one_database_operation_without_client_identity(self):
        calls = []

        def write(request):
            self.assertEqual(request.url.path, '/rest/v1/rpc/write_assessment')
            self.assertEqual(request.method, 'POST')
            calls.append(json.loads(request.content))
            return httpx.Response(200, json={'draft_key': self.draft_key, 'revision': 3, 'id': 25, 'created_at': '2026-12-04T00:00:00Z'})

        self.assertEqual(self.upstream(write, 'PUT', '/api/assessment/draft', json={**self.answers, 'draft_key': self.draft_key}).status_code, 200)
        for _ in range(2):
            self.assertEqual(self.upstream(write, 'POST', '/api/assessments', json={'draft_key': self.draft_key, 'revision': 3}).json()['id'], 25)
        self.assertEqual(calls, [{'p_draft_key': self.draft_key, 'p_answers': self.answers, 'p_expected_revision': None},
                                 {'p_draft_key': self.draft_key, 'p_answers': None, 'p_expected_revision': 3},
                                 {'p_draft_key': self.draft_key, 'p_answers': None, 'p_expected_revision': 3}])

    def test_invalid_assessment_fields_are_rejected(self):
        for invalid in ({'user_id': self.user_id}, {'category_ids': ['2']}, {'category_ids': [0]}, {'step': 4},
                        {'local_only': 'false'}, {'preferred_state_code': None}, {'preferred_city': ' '}, {'draft_key': 'bad'}):
            with self.subTest(invalid=invalid):
                response = self.client.put('/api/assessment/draft', headers=self.auth, json={**self.answers, 'draft_key': self.draft_key, **invalid})
                self.assertEqual(response.status_code, 422)
        for invalid in ({'user_id': self.user_id}, {'revision': 0}, {'revision': '3'}, {'revision': None}):
            result = self.client.post('/api/assessments', headers=self.auth, json={'draft_key': self.draft_key, 'revision': 3, **invalid})
            self.assertEqual(result.status_code, 422)
            self.assertEqual(result.headers['cache-control'], 'private, no-store')

    def test_database_errors_are_sanitized(self):
        for code, expected in [('P0002', 404), ('22023', 422), ('23505', 409), ('42501', 403)]:
            with self.subTest(code=code):
                response = self.upstream(lambda req: httpx.Response(400, json={'code': code, 'message': 'private detail'}),
                                         'POST', '/api/assessments', json={'draft_key': self.draft_key, 'revision': 3})
                self.assertEqual(response.status_code, expected)
                self.assertNotIn('private detail', response.text)

    def test_all_assessment_routes_require_a_session(self):
        for method, path, body in [('GET', '/api/assessment', None), ('PUT', '/api/assessment/draft', {**self.answers, 'draft_key': self.draft_key}),
                                   ('POST', '/api/assessments', {'draft_key': self.draft_key, 'revision': 3})]:
            result = self.client.request(method, path, json=body)
            self.assertEqual(result.status_code, 401)
            self.assertEqual(result.headers['cache-control'], 'private, no-store')


if __name__ == '__main__':
    unittest.main()
