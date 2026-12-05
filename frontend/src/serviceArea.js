import { states } from './states.js'

export function serviceArea(program) {
  const coverage = program.program_service_areas.map(area => {
    if (area.area_type === 'nationwide') return 'Nationwide (United States)'
    if (area.area_type === 'statewide') return `Statewide in ${states[area.state_code] || area.state_code}`
    return `Local in ${area.city}, ${area.state_code}`
  })
  return [...new Set(coverage)].join(' · ') || 'Geographic coverage unknown'
}
