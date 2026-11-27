/**
 * Benchmark for the flight-time model: typical scheduled block times (gate to
 * gate, minutes) on well-known routes, both directions where winds matter.
 * Rounded from published airline timetables; real schedules vary by season,
 * carrier and year by several minutes, and include some schedule padding.
 * The model is calibrated against this set at a neutral season (April).
 */
export const BENCHMARK: [string, string, number][] = [
	["BLI", "SEA", 45], ["SEA", "PDX", 60], ["SEA", "GEG", 65], ["LAX", "SFO", 85], ["SFO", "LAX", 85],
	["JFK", "BOS", 80], ["BOS", "JFK", 85], ["LGA", "ORD", 165], ["ORD", "LGA", 135], ["ATL", "MCO", 90],
	["DEN", "LAX", 155], ["LAX", "DEN", 135], ["SEA", "PHX", 170], ["PHX", "SEA", 185], ["JFK", "LAX", 375],
	["LAX", "JFK", 320], ["SEA", "ANC", 210], ["ANC", "SEA", 200], ["LAX", "HNL", 350], ["HNL", "LAX", 320],
	["LHR", "CDG", 75], ["LHR", "AMS", 80], ["LHR", "MAD", 140], ["MAD", "LHR", 145], ["LHR", "JFK", 480],
	["JFK", "LHR", 415], ["FRA", "JFK", 525], ["JFK", "FRA", 455], ["LHR", "DXB", 415], ["DXB", "LHR", 460],
	["LHR", "SIN", 790], ["SIN", "LHR", 835], ["SYD", "MEL", 90], ["SYD", "LAX", 830], ["LAX", "SYD", 900],
	["NRT", "LAX", 600], ["LAX", "NRT", 705], ["HKG", "SIN", 235], ["DEL", "BOM", 135], ["YVR", "YYZ", 260],
	["YYZ", "YVR", 300], ["CDG", "NCE", 90], ["GRU", "GIG", 65], ["DXB", "JFK", 840], ["JFK", "DXB", 750],
	["BLI", "PHX", 175],
];
