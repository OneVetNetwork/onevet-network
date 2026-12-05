"""Veteran-action API checks with isolated database and mail fixtures."""
import json
import os
import unittest
from unittest.mock import patch

import httpx
from fastapi.testclient import TestClient

from backend import main
from backend.recommendation_delivery import format_recommendations

CLIENT = httpx.AsyncClient
OWNER = '10000000-0000-4000-8000-000000000001'
RECIPIENT = '10000000-0000-4000-8000-000000000002'
EMAIL = 'verified@example.test'
STAMP = '2026-12-05T00:00:00Z'
PROGRAM = {'id': 3, 'name': 'Housing help', 'website_url': 'https://provider.example.test/program',
           'application_url': 'https://provider.example.test/apply', 'last_verified_at': STAMP,
           'program_service_areas': [{'area_type': 'local', 'city': 'Oceanside', 'state_code': 'CA'}],
           'organizations': {'name': 'Veteran provider', 'contact_phone': '555-0100', 'contact_email': 'provider@example.test'}}
MATCH = {'program_id': 3, 'reason_for_match': 'Matches your Housing need.', 'match_score': 100, 'programs': PROGRAM}


class ActionApiTests(unittest.TestCase):
    def setUp(self):
        settings = patch.dict(os.environ, {'SUPABASE_URL': 'https://example.supabase.co', 'SUPABASE_PUBLISHABLE_KEY': 'sb_publishable_fixture',
                                           'ONEVET_RESEND_API_KEY': 'mail-fixture-key', 'ONEVET_EMAIL_FROM': 'mail@example.test'})
        settings.start()
        self.addCleanup(settings.stop)
        self.client = TestClient(main.app)
        self.addCleanup(self.client.close)
        self.saved = set()
        self.shares = []
        self.referral = None
        self.mail = []
        self.mail_status = 200

    def request(self, method, path, user=OWNER, **options):
        transport = httpx.MockTransport(self.upstream)
        with patch.object(main.httpx, 'AsyncClient', side_effect=lambda **settings: CLIENT(transport=transport, **settings)):
            return self.client.request(method, path, headers={'Authorization': f'Bearer {user}'}, **options)

    def upstream(self, request):
        path = request.url.path
        actor = request.headers.get('Authorization', '').removeprefix('Bearer ')
        payload = json.loads(request.content) if request.content else {}
        if request.url.host == 'api.resend.com':
            self.assertEqual(request.headers['Authorization'], 'Bearer mail-fixture-key')
            self.mail.append(payload)
            return httpx.Response(self.mail_status, json={'id': 'message-id'} if self.mail_status == 200 else {'secret': 'provider error'})
        if path == '/auth/v1/user':
            return httpx.Response(200, json={'id': actor, 'email': EMAIL, 'email_confirmed_at': STAMP})
        if path.endswith('/saved_programs'):
            if request.method == 'POST':
                self.assertEqual(request.url.params['on_conflict'], 'user_id,program_id')
                self.assertIn('ignore-duplicates', request.headers['Prefer'])
                self.assertEqual(payload['user_id'], actor)
                self.saved.add((actor, payload['program_id']))
                return httpx.Response(201)
            self.assertEqual(request.url.params['user_id'], f'eq.{actor}')
            if request.method == 'DELETE':
                self.saved.discard((actor, int(request.url.params['program_id'].removeprefix('eq.'))))
                return httpx.Response(204)
            return httpx.Response(200, json=[{'program_id': program, 'saved_at': STAMP, 'programs': PROGRAM}
                                              for user, program in self.saved if user == actor])
        if path.endswith('/add_support_plan_program'):
            if actor != OWNER or payload != {'p_assessment_id': 7, 'p_program_id': 3}:
                return httpx.Response(404, json={'code': 'P0002'})
            created = self.referral is None
            self.referral = self.referral or {'id': 12, 'status': 'planned', 'updated_at': STAMP}
            return httpx.Response(200, json={'id': 12, 'created': created})
        if path.endswith('/referrals'):
            self.assertEqual(request.url.params['user_id'], f'eq.{actor}')
            if actor != OWNER or not self.referral or request.url.params['id'] != 'eq.12':
                return httpx.Response(200, json=[])
            self.referral.update(payload)
            return httpx.Response(200, json=[self.referral])
        if path.endswith('/manage_recommendation_shares'):
            if actor != OWNER or payload['p_assessment_id'] != 7:
                return httpx.Response(404, json={'code': 'P0002'})
            if payload['p_email']:
                if payload['p_email'] != 'recipient@example.test':
                    return httpx.Response(400, json={'code': '22023'})
                self.shares = [{'recipient_id': RECIPIENT, 'email': payload['p_email'], 'shared_at': STAMP}]
            if payload['p_revoke_recipient'] == RECIPIENT:
                self.shares = []
            return httpx.Response(200, json=self.shares)
        if path.endswith('/needs_assessments'):
            self.assertEqual(request.url.params['user_id'], f'eq.{actor}')
            rows = [{'id': 7, 'user_id': OWNER, 'created_at': STAMP, 'recommendations_generated_at': STAMP,
                     'assessment_needs': [{'service_categories': {'id': 9, 'name': 'Private intake need'}}], 'recommendations': [MATCH]}] if actor == OWNER else []
            return httpx.Response(200, json=rows)
        if path.endswith('/assessment_shares'):
            self.assertEqual(request.url.params['recipient_user_id'], f'eq.{actor}')
            rows = [{'assessment_id': 7, 'shared_at': STAMP}] if actor == RECIPIENT and self.shares else []
            return httpx.Response(200, json=rows)
        if path.endswith('/recommendations'):
            self.assertEqual(actor, RECIPIENT)
            return httpx.Response(200, json=[MATCH] if self.shares else [])
        self.fail(f'Unexpected upstream request {request.method} {path}')

    def test_save_retries_persist_once_and_delete_uses_verified_owner(self):
        for _ in range(2):
            result = self.request('PUT', '/api/saved-programs/3', json={'user_id': RECIPIENT})
            self.assertTrue(result.json()['saved'])
        self.assertEqual(len(self.request('GET', '/api/saved-programs').json()), 1)
        self.assertEqual(self.request('GET', '/api/saved-programs', user=RECIPIENT).json(), [])
        self.assertEqual(self.request('DELETE', '/api/saved-programs/3', user=RECIPIENT).status_code, 200)
        self.assertEqual(len(self.request('GET', '/api/saved-programs').json()), 1)
        for _ in range(2):
            self.assertFalse(self.request('DELETE', '/api/saved-programs/3').json()['saved'])
        self.assertEqual(self.request('GET', '/api/saved-programs').json(), [])

    def test_support_plan_addition_and_all_owner_statuses(self):
        path, payload = '/api/referrals', {'assessment_id': 7, 'program_id': 3}
        first = self.request('POST', path, json=payload)
        self.assertEqual(first.json(), {'id': 12, 'created': True})
        self.assertEqual(self.request('POST', path, json=payload).json(), {'id': 12, 'created': False})
        self.assertEqual(self.request('POST', path, user=RECIPIENT, json=payload).status_code, 404)
        self.assertEqual(self.request('PATCH', f'{path}/12', user=RECIPIENT, json={'status': 'completed'}).status_code, 404)
        for status in ('contacted', 'applied', 'completed', 'cancelled', 'planned'):
            self.assertEqual(self.request('PATCH', f'{path}/12', json={'status': status}).json()['status'], status)
        self.assertEqual(self.request('PATCH', f'{path}/12', json={'status': 'approved'}).status_code, 422)
        self.assertEqual(self.request('PATCH', f'{path}/12', json={'status': 'planned', 'user_id': RECIPIENT}).status_code, 422)

    def test_share_revoke_and_recipient_only_projection(self):
        path = '/api/assessments/7/shares'
        self.assertEqual(self.request('POST', path, json={'email': 'ineligible@example.test'}).status_code, 422)
        self.assertEqual(self.request('POST', path, user=RECIPIENT, json={'email': EMAIL}).status_code, 404)
        results = '/api/assessments/7/recommendations'
        self.assertEqual(self.request('GET', results, user=RECIPIENT).status_code, 404)
        self.assertEqual(self.request('POST', path, json={'email': 'recipient@example.test'}).json()[0]['recipient_id'], RECIPIENT)
        self.assertEqual(len(self.request('POST', path, json={'email': 'recipient@example.test'}).json()), 1)
        content = self.request('GET', results, user=RECIPIENT).json()
        self.assertEqual(content['assessment'], {'id': 7, 'owned': False, 'shared_at': STAMP})
        self.assertEqual(content['recommendations'], [MATCH])
        self.assertEqual(self.request('DELETE', f'{path}/{RECIPIENT}', user=RECIPIENT).status_code, 404)
        self.assertEqual(self.request('DELETE', f'{path}/{RECIPIENT}').json(), [])
        self.assertEqual(self.request('GET', results, user=RECIPIENT).status_code, 404)
        self.assertEqual(self.request('GET', f'{results}/export', user=RECIPIENT).status_code, 404)

    def test_export_contains_published_results_and_official_contacts(self):
        result = self.request('GET', '/api/assessments/7/recommendations/export')
        self.assertEqual(result.status_code, 200)
        self.assertEqual(result.headers['cache-control'], 'private, no-store')
        self.assertEqual(result.json()['filename'], 'onevet-recommendations-7.txt')
        text = result.json()['content']
        for value in ('Housing help', 'Matches your Housing need', 'Oceanside, CA', PROGRAM['application_url'], '555-0100', 'provider@example.test'):
            self.assertIn(value, text)
        self.assertNotIn('Private intake need', text)
        self.assertNotIn('javascript:', format_recommendations([{**MATCH, 'programs': {**PROGRAM, 'application_url': 'javascript:bad'}}]))

    def test_email_uses_verified_address_and_reports_provider_failure(self):
        path = '/api/assessments/7/recommendations/email'
        self.assertEqual(self.client.post(path).status_code, 401)
        self.assertEqual(self.request('POST', path, user=RECIPIENT).status_code, 404)
        self.assertEqual(self.mail, [])
        with patch.dict(os.environ, {'ONEVET_RESEND_API_KEY': ''}):
            self.assertEqual(self.request('POST', path).status_code, 503)
        self.assertEqual(self.mail, [])
        self.mail_status = 422
        failed = self.request('POST', path, json={'email': 'different@example.test'})
        self.assertEqual(failed.status_code, 502)
        self.assertNotIn('provider error', failed.text)
        self.assertEqual(self.mail[0]['to'], [EMAIL])
        self.mail_status = 200
        accepted = self.request('POST', path)
        self.assertEqual(accepted.status_code, 202)
        self.assertEqual(accepted.json(), {'status': 'queued'})


if __name__ == '__main__':
    unittest.main()
