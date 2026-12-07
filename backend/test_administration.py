"""Role-boundary API tests. PostgreSQL permission checks run separately."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import main


CLIENT = httpx.AsyncClient
ADMIN = '10000000-0000-4000-8000-000000000001'
OWNER = '10000000-0000-4000-8000-000000000002'
CASE_MANAGER = '10000000-0000-4000-8000-000000000003'
CAREGIVER = '10000000-0000-4000-8000-000000000004'
PROVIDER = '10000000-0000-4000-8000-000000000005'


class AdministrationTests(unittest.TestCase):
    def setUp(self):
        settings = patch.dict(os.environ, {'SUPABASE_URL': 'https://example.supabase.co',
                                           'SUPABASE_PUBLISHABLE_KEY': 'sb_publishable_fixture'})
        settings.start()
        self.addCleanup(settings.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.calls = []
        self.access = 'none'

    def request(self, method, path, user=OWNER, **options):
        transport = httpx.MockTransport(self.upstream)
        with patch.object(main.httpx, 'AsyncClient', side_effect=lambda **kwargs: CLIENT(transport=transport, **kwargs)):
            return self.client.request(method, path, headers={'Authorization': f'Bearer {user}'}, **options)

    def upstream(self, request):
        user = request.headers['Authorization'].removeprefix('Bearer ')
        self.assertEqual(request.headers['apikey'], 'sb_publishable_fixture')
        name = request.url.path.rsplit('/', 1)[-1]
        if name == 'user':
            return httpx.Response(200, json={'id': user, 'email': 'fixture@example.test',
                                             'email_confirmed_at': '2026-12-05T00:00:00Z',
                                             'user_metadata': {'account_role': 'admin'}})
        payload = json.loads(request.content)
        self.calls.append((user, name, payload))
        if name in ('admin_records', 'admin_write'):
            if user != ADMIN:
                return httpx.Response(403, json={'code': '42501'})
            if name == 'admin_records':
                return httpx.Response(200, json=[])
            if payload['p_action'] == 'account' and payload['p_data']['user_id'] == ADMIN:
                return httpx.Response(404, json={'code': 'P0002'})
            return httpx.Response(200, json={'id': 3})
        if name == 'manage_referral_access':
            if user != OWNER or payload['p_assessment_id'] != 7 or payload['p_recipient'] != CASE_MANAGER:
                return httpx.Response(404, json={'code': 'P0002'})
            self.access = payload['p_access']
            return httpx.Response(200, json=[{'referral_access': self.access}])
        if name == 'shared_referral_progress':
            if user != CASE_MANAGER or payload['p_assessment_id'] != 7 or self.access == 'none':
                return httpx.Response(404, json={'code': 'P0002'})
            if self.access == 'view' and payload['p_referral_id'] is not None:
                return httpx.Response(403, json={'code': '42501'})
            return httpx.Response(200, json={'access': self.access, 'items': []})
        if name == 'submit_program_report':
            return httpx.Response(200, json={'received': True})
        if name == 'delete_private_data':
            return httpx.Response(200, json={'deleted': True})
        if name == 'provider_portal':
            if user != PROVIDER:
                return httpx.Response(403, json={'code': '42501'})
            if payload['p_action'] == 'referrals':
                return httpx.Response(200, json=[])
            if payload['p_program_id'] not in (None, 3):
                return httpx.Response(404, json={'code': 'P0002'})
            return httpx.Response(200, json={'id': 3})
        if name == 'share_referral_with_organization':
            if user != OWNER or payload['p_organization_id'] != 2:
                return httpx.Response(404, json={'code': 'P0002'})
            return httpx.Response(200, json={'shared': payload['p_share']})
        self.fail(f'Unexpected request for {name}')

    def test_administrator_guard_and_private_cache(self):
        path = '/api/admin/accounts'
        self.assertEqual(self.client.get(path).status_code, 401)
        for actor in (OWNER, CASE_MANAGER, CAREGIVER):
            result = self.request('GET', path, user=actor)
            self.assertEqual(result.status_code, 403)
            self.assertEqual(result.headers['cache-control'], 'private, no-store')
            result = self.request('POST', '/api/admin/organizations', user=actor,
                                  json={'name': 'Organization', 'organization_type': 'nonprofit'})
            self.assertEqual(result.status_code, 403)
        self.assertEqual(self.request('GET', path, user=ADMIN).status_code, 200)
        self.assertEqual(self.request('GET', '/api/admin/assessments', user=ADMIN).status_code, 422)

    def test_admin_input_and_profile_role_are_restricted(self):
        path = '/api/admin/accounts'
        payload = {'user_id': OWNER, 'role': 'case_manager', 'status': 'active', 'confirmation': 'change_account'}
        self.assertEqual(self.request('PUT', path, user=ADMIN, json=payload).status_code, 200)
        self.assertEqual(self.request('PUT', path, user=ADMIN, json={**payload, 'role': 'admin'}).status_code, 422)
        self.assertEqual(self.request('PUT', path, user=ADMIN, json={**payload, 'user_id': ADMIN}).status_code, 404)
        self.assertEqual(self.request('PATCH', '/api/profile', json={'account_role': 'admin'}).status_code, 422)
        program = {'organization_id': 1, 'name': 'Housing program', 'delivery_mode': 'hybrid',
                   'category_ids': [1], 'criteria': [], 'service_areas': [{'area_type': 'local', 'state_code': 'CA'}]}
        self.assertEqual(self.request('POST', '/api/admin/programs', user=ADMIN, json=program).status_code, 422)
        program['service_areas'][0]['city'] = 'Oceanside'
        self.assertEqual(self.request('POST', '/api/admin/programs', user=ADMIN, json=program).status_code, 200)
        self.assertEqual(self.calls[-1][2]['p_data']['service_areas'], program['service_areas'])
        self.assertEqual(self.request('POST', '/api/admin/programs', user=ADMIN,
                                      json={**program, 'application_url': 'javascript:bad'}).status_code, 422)

    def test_category_slug_accepts_underscores_and_hyphens(self):
        for slug in ('behavioral_health', 'behavioral-health', 'behavioral_health-support'):
            with self.subTest(slug=slug):
                payload = {'name': 'Behavioral Health Services', 'slug': slug}
                response = self.request('PUT', '/api/admin/categories/3', user=ADMIN, json=payload)
                self.assertEqual(response.json(), {'id': 3})
                self.assertEqual(self.calls[-1], (ADMIN, 'admin_write', {
                    'p_action': 'save_category', 'p_id': 3, 'p_data': payload,
                }))

        response = self.request('PUT', '/api/admin/categories/3', user=ADMIN,
                                json={'name': 'Behavioral Health', 'slug': 'behavioral health'})
        self.assertEqual(response.status_code, 422)

    def test_referral_consent_view_update_and_revoke(self):
        consent = f'/api/assessments/7/referral-access/{CASE_MANAGER}'
        progress = '/api/shared-referrals/7'
        self.assertEqual(self.request('GET', progress, user=CASE_MANAGER).status_code, 404)
        self.assertEqual(self.request('PUT', consent, user=CASE_MANAGER, json={'access': 'view'}).status_code, 404)
        self.assertEqual(self.request('PUT', consent, json={'access': 'view'}).status_code, 200)
        self.assertEqual(self.request('GET', progress, user=CASE_MANAGER).status_code, 200)
        self.assertEqual(self.request('GET', progress, user=CAREGIVER).status_code, 404)
        self.assertEqual(self.request('PATCH', f'{progress}/2', user=CASE_MANAGER, json={'status': 'applied'}).status_code, 403)
        self.assertEqual(self.request('PUT', consent, json={'access': 'update'}).status_code, 200)
        self.assertEqual(self.request('PATCH', f'{progress}/2', user=CASE_MANAGER, json={'status': 'applied'}).status_code, 200)
        self.assertEqual(self.request('PUT', consent, json={'access': 'none'}).status_code, 200)
        self.assertEqual(self.request('GET', progress, user=CASE_MANAGER).status_code, 404)

    def test_report_and_data_deletion_inputs_are_minimal(self):
        report = '/api/programs/3/report'
        self.assertEqual(self.client.post(report, json={'reason': 'broken_link'}).status_code, 401)
        self.assertEqual(self.request('POST', report, json={'reason': 'broken_link', 'notes': 'private'}).status_code, 422)
        self.assertEqual(self.request('POST', report, json={'reason': 'other'}).status_code, 422)
        self.assertEqual(self.request('POST', report, json={'reason': 'broken_link'}).status_code, 200)
        deletion = '/api/privacy/delete-data'
        self.assertEqual(self.request('POST', deletion, json={'confirmation': 'yes'}).status_code, 422)
        self.assertEqual(self.request('POST', deletion, json={'confirmation': 'DELETE MY DATA', 'user_id': ADMIN}).status_code, 422)
        response = self.request('POST', deletion, json={'confirmation': 'DELETE MY DATA'})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['cache-control'], 'private, no-store')
        self.assertEqual(self.calls[-1], (OWNER, 'delete_private_data', {'p_confirmation': 'DELETE MY DATA'}))

    def test_provider_scope_and_explicit_organization_sharing(self):
        path = '/api/provider/programs'
        record = {'name': 'Program listing', 'delivery_mode': 'online'}
        self.assertEqual(self.request('GET', '/api/provider/referrals').status_code, 403)
        self.assertEqual(self.request('POST', path, user=PROVIDER, json={**record, 'organization_id': 2}).status_code, 422)
        self.assertEqual(self.request('PUT', f'{path}/78', user=PROVIDER, json=record).status_code, 404)
        response = self.request('PUT', f'{path}/3', user=PROVIDER, json=record)
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.headers['cache-control'], 'private, no-store')
        consent = '/api/referrals/1/organization-share'
        self.assertEqual(self.request('PUT', consent, user=PROVIDER, json={'shared': True, 'organization_id': 2}).status_code, 404)
        self.assertEqual(self.request('PUT', consent, json={'shared': True, 'organization_id': 3}).status_code, 404)
        self.assertEqual(self.request('PUT', consent, json={'shared': 'true', 'organization_id': 2}).status_code, 422)
        self.assertEqual(self.request('PUT', consent, json={'shared': True, 'organization_id': 2}).json(), {'shared': True})


if __name__ == '__main__':
    unittest.main()
