"""Plain-text results for printing, downloading and verified-address email."""
import os
from urllib.parse import urlsplit

import httpx


def official_link(value):
    try:
        url = urlsplit(value or '')
        return value if url.scheme in ('https', 'http') and url.hostname else None
    except ValueError:
        return None


def service_area_text(program):
    coverage = []
    for area in program.get('program_service_areas', []):
        if area['area_type'] == 'nationwide':
            coverage.append('Nationwide (United States)')
        elif area['area_type'] == 'statewide':
            coverage.append(f"Statewide in {area['state_code']}")
        else:
            coverage.append(f"Local in {area['city']}, {area['state_code']}")
    return '; '.join(dict.fromkeys(coverage)) or 'Geographic coverage unknown'


def format_recommendations(recommendations):
    sections = ['OneVet Network program recommendations', 'Providers determine eligibility and acceptance. Use the official contacts and links to learn more.']
    for match in recommendations:
        program = match['programs']
        provider = program.get('organizations') or {}
        lines = [program['name']]
        if provider.get('name'):
            lines.append(f"Organization: {provider['name']}")
        lines.extend([f"Reason for match: {match['reason_for_match']}", f'Service area: {service_area_text(program)}'])
        links = [('Official application', program.get('application_url')), ('Program website', program.get('website_url')),
                 ('Organization website', provider.get('website_url'))]
        included = set()
        for label, href in links:
            if official_link(href) and href not in included:
                lines.append(f'{label}: {href}')
                included.add(href)
        for field, label in [('contact_phone', 'Phone'), ('contact_email', 'Email')]:
            value = program.get(field) or provider.get(field)
            if value:
                lines.append(f'{label}: {value}')
        if program.get('last_verified_at'):
            lines.append(f"Listing last verified: {program['last_verified_at'][:10]}")
        sections.append('\n'.join(lines))
    if not recommendations:
        sections.append('No published programs matched this assessment.')
    return '\n\n'.join(sections) + '\n'


class EmailUnavailable(Exception):
    pass


class EmailDeliveryError(Exception):
    pass


async def email_recommendations(recipient, content):
    api_key = os.getenv('ONEVET_RESEND_API_KEY', '').strip()
    sender = os.getenv('ONEVET_EMAIL_FROM', '').strip()
    if not api_key or not sender:
        raise EmailUnavailable
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            result = await client.post('https://api.resend.com/emails', headers={'Authorization': f'Bearer {api_key}'}, json={
                'from': sender, 'to': [recipient], 'subject': 'Your OneVet Network recommendations', 'text': content,
            })
        result.raise_for_status()
        receipt = result.json()
        if not isinstance(receipt, dict) or not isinstance(receipt.get('id'), str) or not receipt['id']:
            raise ValueError('Email service did not acknowledge the request')
    except (httpx.HTTPError, ValueError):
        raise EmailDeliveryError from None
