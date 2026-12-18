import { matchTracks, reviewName } from './organizer.js';

const textFields = ['genre', 'mood'];
const numericFields = { bpm: [1, 400], energy: [0, 1], danceability: [0, 1] };
const operators = ['equals', 'atLeast', 'atMost'];

function object(properties) {
  return { type: 'object', properties, required: Object.keys(properties), additionalProperties: false };
}

export const planSchema = object({
  allowOverlap: { type: 'boolean' },
  playlists: { type: 'array', items: object({
    name: { type: 'string' },
    limit: { type: 'integer' },
    rules: { type: 'array', items: object({
      field: { type: 'string', enum: [...textFields, ...Object.keys(numericFields)] },
      operator: { type: 'string', enum: operators },
      value: { type: 'string' },
      required: { type: 'boolean' },
      weight: { type: 'integer' },
    }) },
  }) },
});

function hasKeys(value, schema) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).length === schema.required.length
    && schema.required.every((key) => Object.hasOwn(value, key));
}

function validRule(rule) {
  if (!hasKeys(rule, planSchema.properties.playlists.items.properties.rules.items)
    || typeof rule.value !== 'string' || !rule.value.trim() || rule.value.length > 60
    || typeof rule.required !== 'boolean' || !Number.isInteger(rule.weight) || rule.weight < 1 || rule.weight > 5) {
    return false;
  }
  if (textFields.includes(rule.field)) return rule.operator === 'equals';
  if (!Object.hasOwn(numericFields, rule.field) || !operators.includes(rule.operator)
    || !/^\d+(?:\.\d+)?$/.test(rule.value)) return false;
  const [min, max] = numericFields[rule.field];
  return Number(rule.value) >= min && Number(rule.value) <= max;
}

export function validatePlan(plan) {
  if (!hasKeys(plan, planSchema) || typeof plan.allowOverlap !== 'boolean'
    || !Array.isArray(plan.playlists) || plan.playlists.length < 1 || plan.playlists.length > 15) {
    throw new Error('A plan must contain 1–15 playlists and say whether songs can overlap.');
  }
  const names = new Set([reviewName.toLowerCase()]);
  for (const playlist of plan.playlists) {
    if (!hasKeys(playlist, planSchema.properties.playlists.items)
      || typeof playlist.name !== 'string' || !playlist.name.trim() || playlist.name.length > 80
      || names.has(playlist.name.trim().toLowerCase()) || !Number.isInteger(playlist.limit)
      || playlist.limit < 1 || playlist.limit > 1000 || !Array.isArray(playlist.rules)
      || playlist.rules.length < 1 || playlist.rules.length > 8 || !playlist.rules.every(validRule)) {
      throw new Error('Each playlist needs a unique name, a limit of 1–1,000, and 1–8 supported rules.');
    }
    names.add(playlist.name.trim().toLowerCase());
  }
  return plan;
}

function matches(value, { field, operator, value: expected }) {
  if (value == null || value === '') return false;
  if (textFields.includes(field)) return value.toLowerCase() === expected.trim().toLowerCase();
  const target = Number(expected);
  if (operator === 'atLeast') return value >= target;
  if (operator === 'atMost') return value <= target;
  return value === target;
}

export function applyPlan(tracks, catalog, input) {
  const plan = validatePlan(input);
  const candidates = matchTracks(tracks, catalog);
  const assigned = new Set();
  const groups = plan.playlists.map((playlist) => {
    const ranked = [];
    for (const track of candidates) {
      if (!plan.allowOverlap && assigned.has(track.id)) continue;
      let score = 0;
      const reasons = new Set();
      for (const rule of playlist.rules) {
        if (matches(track[rule.field], rule)) {
          score += rule.weight;
          reasons.add(`${rule.field.toUpperCase()}: ${track[rule.field]}`);
        } else if (rule.required) {
          score = 0;
          break;
        }
      }
      if (score) ranked.push({ track, score, reasons: [...reasons] });
    }
    ranked.sort((a, b) => b.score - a.score);
    return {
      name: playlist.name.trim(),
      tracks: ranked.slice(0, playlist.limit).map(({ track, reasons }) => {
        assigned.add(track.id);
        return { ...track, reasons };
      }),
    };
  });
  return groups.concat({
    name: reviewName,
    tracks: candidates.filter(({ id }) => !assigned.has(id)),
    review: true,
  });
}
