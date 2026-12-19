import { matchTracks, numericTags, reviewName, textTags } from './organizer.js';

const textFields = textTags;
const numericFields = numericTags;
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
    || typeof rule.field !== 'string' || typeof rule.value !== 'string' || !rule.value.trim() || rule.value.length > 60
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
    for (const [field, rules] of Object.entries(Object.groupBy(playlist.rules, (rule) => rule.field))) {
      if (textFields.includes(field)) {
        const required = rules.filter((rule) => rule.required).map((rule) => rule.value.trim().toLowerCase());
        if (new Set(required).size > 1) throw new Error(`Conflicting required ${field} labels.`);
      } else {
        const min = Math.max(...rules.filter((rule) => rule.operator !== 'atMost').map((rule) => Number(rule.value)));
        const max = Math.min(...rules.filter((rule) => rule.operator !== 'atLeast').map((rule) => Number(rule.value)));
        if (min > max) throw new Error(`Conflicting ${field} bounds.`);
      }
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

function ranker(rules) {
  const required = rules.filter((rule) => rule.required);
  const fields = Object.entries(Object.groupBy(rules, (rule) => rule.field)).map(([field, tests]) => ({
    field, tests, weight: Math.max(...tests.map((rule) => rule.weight)),
    bounded: tests.some((rule) => rule.operator === 'atLeast') && tests.some((rule) => rule.operator === 'atMost'),
  }));
  const total = fields.reduce((sum, { weight }) => sum + weight, 0);
  const infer = !required.length && fields.length > 1;
  return (track) => {
    if (!required.every((rule) => matches(track[rule.field], rule))) return null;
    let score = 0;
    const reasons = [];
    for (const { field, tests, weight, bounded } of fields) {
      const value = track[field];
      if (value == null || value === '') continue;
      const estimate = field === 'genre' && track.source === 'Artist estimate';
      // A range is one observation, never two independent votes.
      let points = weight;
      if (textFields.includes(field)) {
        points = Math.max(0, ...tests.filter((rule) => matches(value, rule)).map((rule) => rule.weight));
        if (infer && field === 'genre' && !estimate && !points) return null;
      } else if (!tests.every((rule) => matches(value, rule))) {
        if (infer && bounded) return null;
        points = Math.max(0, ...tests.filter((rule) => rule.required).map((rule) => rule.weight));
      }
      if (!points) continue;
      score += estimate ? points / 2 : points;
      reasons.push(`${field.toUpperCase()}: ${value}${estimate ? ' (artist estimate)' : ''}`);
    }
    if (!score || (infer && (reasons.length < 2 || score < total / 2))) return null;
    return { track, score: score / total, reasons };
  };
}

export function applyPlan(tracks, catalog, input) {
  const plan = validatePlan(input);
  const candidates = matchTracks(tracks, catalog);
  const groups = plan.playlists.map(({ name }) => ({ name: name.trim(), tracks: [] }));
  const ranked = [];
  for (const [index, playlist] of plan.playlists.entries()) {
    const rank = ranker(playlist.rules);
    for (const track of candidates) {
      const match = rank(track);
      if (match) ranked.push({ ...match, index });
    }
  }
  // Compete across playlists before filling slots. Stable ties keep plan and input order.
  ranked.sort((a, b) => b.score - a.score || b.reasons.length - a.reasons.length);
  const assigned = new Set();
  for (const { index, track, reasons } of ranked) {
    const group = groups[index];
    if (group.tracks.length >= plan.playlists[index].limit || (!plan.allowOverlap && assigned.has(track.id))) continue;
    group.tracks.push({ ...track, reasons });
    assigned.add(track.id);
  }
  return groups.concat({
    name: reviewName,
    tracks: candidates.filter(({ id }) => !assigned.has(id)),
    review: true,
  });
}
