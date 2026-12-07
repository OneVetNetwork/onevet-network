"""Deterministic relevance ranking using only the assessment and catalog."""

CATEGORY_POINTS = 70


def program_category_ids(program):
    return {
        link['service_categories']['id']
        for link in program.get('program_categories', [])
        if link.get('service_categories')
    }


def coverage_match(areas, state, city, local_only):
    """Return location points and a supported description, or exclude the program."""
    city = (city or '').strip().casefold()
    if not areas:
        return None if local_only else (0, 'Geographic coverage is not listed. Ask the provider where it serves.')
    if not state:
        return None if local_only else (15, 'The provider lists a service area, and you selected no preferred location.')

    local_areas = [
        area for area in areas
        if area['area_type'] == 'local' and area.get('state_code') == state
        and (not city or (area.get('city') or '').strip().casefold() == city)
    ]
    if city and local_areas:
        listed_city = min(area['city'].strip() for area in local_areas)
        return 30, f'Local service is listed in {listed_city}, {state}.'
    if local_only:
        return (25, f'Local service locations are listed in {state}. Confirm the location with the provider.') if local_areas else None
    if any(area['area_type'] == 'statewide' and area.get('state_code') == state for area in areas):
        return 30, f'Statewide service is listed in {state}.'
    if any(area['area_type'] == 'nationwide' for area in areas):
        return 25, 'The listing records nationwide coverage.'
    if local_areas:
        return 25, f'Local service locations are listed in {state}. Confirm the location with the provider.'
    return None


def rank_programs(needs, preferences, programs):
    """Rank every category match. Eligibility text contributes no points."""
    need_names = {category['id']: category['name'] for category in needs}
    if not need_names:
        return []

    results = []
    for program in programs:
        if program.get('status') != 'published':
            continue
        provider = program.get('organizations') or {}
        if preferences['nonprofit_only'] and provider.get('organization_type') != 'nonprofit':
            continue

        matched = need_names.keys() & program_category_ids(program)
        if not matched:
            continue
        coverage = coverage_match(
            program.get('program_service_areas', []), preferences['preferred_state_code'],
            preferences['preferred_city'], preferences['local_only'],
        )
        if coverage is None:
            continue

        geography_points, geography_reason = coverage
        names = ', '.join(sorted((need_names[category_id] for category_id in matched), key=str.casefold))
        category_reason = f'Matches your {names} need.' if len(matched) == 1 else f'Matches your selected needs: {names}.'
        reason = f'{category_reason} {geography_reason}'
        score = CATEGORY_POINTS * len(matched) // len(need_names) + geography_points
        results.append((program['name'].casefold(), {
            'program_id': program['id'], 'reason_for_match': reason, 'match_score': score,
        }))

    results.sort(key=lambda item: (-item[1]['match_score'], item[0], item[1]['program_id']))
    return [result for _, result in results]
