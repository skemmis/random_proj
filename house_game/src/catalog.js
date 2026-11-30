// Furniture and prop catalog shared by the editor and the 3D game.
// Sizes are in meters: w = width (local x), d = depth (local y in the editor,
// z in 3D), h = height. `solid: false` props (rugs, mats) don't block walking.
// `action` is the default interaction when you walk up and press E
// (see ACTIONS in content.js). Any item can override it in the editor.

export const CATALOG = {
  // Living
  sofa:        { label: 'Sofa',            cat: 'Living',   w: 2.1, d: 0.9, h: 0.85, color: '#5b6c8f', action: 'nap' },
  armchair:    { label: 'Armchair',        cat: 'Living',   w: 0.9, d: 0.9, h: 0.85, color: '#7d6b5b' },
  coffee_table:{ label: 'Coffee table',    cat: 'Living',   w: 1.1, d: 0.6, h: 0.42, color: '#8a6a4a' },
  tv:          { label: 'TV + stand',      cat: 'Living',   w: 1.6, d: 0.45, h: 1.25, color: '#222222', action: 'tv' },
  rug:         { label: 'Rug',             cat: 'Living',   w: 2.4, d: 1.7, h: 0.01, color: '#b9785a', solid: false },
  bookshelf:   { label: 'Bookshelf',       cat: 'Living',   w: 1.0, d: 0.35, h: 1.9, color: '#6d5137' },
  plant:       { label: 'Plant',           cat: 'Living',   w: 0.5, d: 0.5, h: 1.3, color: '#3f8a4a' },
  lamp:        { label: 'Floor lamp',      cat: 'Living',   w: 0.4, d: 0.4, h: 1.6, color: '#d8c9a3' },
  fireplace:   { label: 'Fireplace',       cat: 'Living',   w: 1.5, d: 0.45, h: 1.4, color: '#2b2b2b', action: 'fireplace' },
  bench:       { label: 'Bench',           cat: 'Living',   w: 1.6, d: 0.45, h: 0.45, color: '#4a3528' },

  // Structure
  stairs:      { label: 'Stairs (up one floor)', cat: 'Structure', w: 1.1, d: 4.4, h: 3.0, color: '#d9b98a', solid: false },
  railing:     { label: 'Railing',         cat: 'Structure', w: 2.0, d: 0.06, h: 1.05, color: '#b8bcc2' },
  column:      { label: 'Column / post',   cat: 'Structure', w: 0.25, d: 0.25, h: 2.8, color: '#4b4f55' },
  pergola:     { label: 'Pergola (roof)',  cat: 'Structure', w: 6.0, d: 4.0, h: 2.9, color: '#4b4f55', solid: false },

  // Kitchen
  counter:     { label: 'Counter',         cat: 'Kitchen',  w: 2.4, d: 0.65, h: 0.92, color: '#d9d4cc' },
  island:      { label: 'Kitchen island',  cat: 'Kitchen',  w: 1.8, d: 0.9, h: 0.92, color: '#e6e1d8' },
  fridge:      { label: 'Fridge',          cat: 'Kitchen',  w: 0.9, d: 0.75, h: 1.85, color: '#c9ced3', action: 'smoothie' },
  stove:       { label: 'Stove',           cat: 'Kitchen',  w: 0.76, d: 0.65, h: 0.92, color: '#3a3a3a' },
  dining_table:{ label: 'Dining table',    cat: 'Kitchen',  w: 1.6, d: 0.9, h: 0.76, color: '#8a6a4a' },
  chair:       { label: 'Chair',           cat: 'Kitchen',  w: 0.45, d: 0.45, h: 0.9, color: '#6d5137' },
  supplement_shelf: { label: 'Supplement shelf', cat: 'Wellness', w: 1.0, d: 0.35, h: 1.5, color: '#f2efe8', action: 'supplements' },

  // Bedroom / office
  bed:         { label: 'Bed (queen)',     cat: 'Bedroom',  w: 1.6, d: 2.1, h: 0.6, color: '#e8e3da', action: 'sleep' },
  nightstand:  { label: 'Nightstand',      cat: 'Bedroom',  w: 0.5, d: 0.4, h: 0.55, color: '#6d5137' },
  dresser:     { label: 'Dresser',         cat: 'Bedroom',  w: 1.4, d: 0.5, h: 0.9, color: '#6d5137' },
  desk:        { label: 'Standing desk',   cat: 'Bedroom',  w: 1.4, d: 0.7, h: 1.05, color: '#3d3d3d', action: 'work' },

  // Bathroom
  toilet:      { label: 'Toilet',          cat: 'Bathroom', w: 0.4, d: 0.7, h: 0.8, color: '#f4f4f4', action: 'toilet' },
  sink:        { label: 'Vanity sink',     cat: 'Bathroom', w: 0.9, d: 0.5, h: 0.85, color: '#f4f4f4' },
  shower:      { label: 'Shower',          cat: 'Bathroom', w: 0.9, d: 0.9, h: 2.0, color: '#bfe3ef', action: 'shower' },
  bathtub:     { label: 'Bathtub',         cat: 'Bathroom', w: 1.7, d: 0.75, h: 0.55, color: '#f4f4f4' },

  // Wellness
  cold_plunge: { label: 'Cold plunge',     cat: 'Wellness', w: 1.7, d: 0.85, h: 0.75, color: '#9fb3c4', action: 'plunge' },
  sauna:       { label: 'Sauna',           cat: 'Wellness', w: 1.5, d: 1.5, h: 2.1, color: '#b98955', action: 'sauna' },
  red_light:   { label: 'Red light panel', cat: 'Wellness', w: 0.6, d: 0.2, h: 1.6, color: '#2a2a2a', action: 'redlight' },
  gym_rack:    { label: 'Squat rack',      cat: 'Wellness', w: 1.3, d: 1.3, h: 2.2, color: '#2b2b2b', action: 'workout' },
  yoga_mat:    { label: 'Yoga mat',        cat: 'Wellness', w: 0.65, d: 1.8, h: 0.01, color: '#7a5cff', solid: false, action: 'meditate' },
  kettlebell:  { label: 'Kettlebell',      cat: 'Wellness', w: 0.3, d: 0.3, h: 0.35, color: '#1d1d1d', action: 'workout' },

  // Outside
  car:         { label: 'Car',             cat: 'Outside',  w: 1.9, d: 4.6, h: 1.45, color: '#c23b5a', action: 'car' },
  palm:        { label: 'Palm tree',       cat: 'Outside',  w: 0.6, d: 0.6, h: 5.0, color: '#7a5a3a' },
  grill:       { label: 'Grill',           cat: 'Outside',  w: 0.7, d: 0.5, h: 1.1, color: '#333333', action: 'grill' },
  lounge_chair:{ label: 'Lounge chair',    cat: 'Outside',  w: 0.7, d: 1.9, h: 0.45, color: '#ffffff', action: 'nap' },
  hot_tub:     { label: 'Hot tub',         cat: 'Outside',  w: 2.1, d: 2.1, h: 0.9, color: '#6b4f3a', action: 'hottub' },
  firepit:     { label: 'Fire pit',        cat: 'Outside',  w: 1.2, d: 1.2, h: 0.4, color: '#6e6258', action: 'firepit' },
  adirondack:  { label: 'Adirondack chair',cat: 'Outside',  w: 0.8, d: 0.9, h: 0.95, color: '#4a3f38' },
  outdoor_table:{ label: 'Outdoor dining', cat: 'Outside',  w: 2.4, d: 1.0, h: 0.75, color: '#c9c2b4' },
  garden_bed:  { label: 'Raised garden bed', cat: 'Outside', w: 1.2, d: 2.4, h: 0.45, color: '#8a6a4a', action: 'garden' },
  boulder:     { label: 'Boulder',         cat: 'Outside',  w: 1.0, d: 0.8, h: 0.6, color: '#b9a88f' },
  tree:        { label: 'Oak tree',        cat: 'Outside',  w: 0.8, d: 0.8, h: 8.0, color: '#5b4632' },
  hedge:       { label: 'Hedge / shrubs',  cat: 'Outside',  w: 3.0, d: 0.9, h: 1.0, color: '#4f7d3a' },
  stone_wall:  { label: 'Stone wall',      cat: 'Outside',  w: 3.0, d: 0.4, h: 0.6, color: '#bfae92' },

  // Generic
  box:         { label: 'Box (generic)',   cat: 'Generic',  w: 1.0, d: 1.0, h: 1.0, color: '#999999' },
};

export const CATEGORIES = [...new Set(Object.values(CATALOG).map((c) => c.cat))];

export const FLOORS = {
  wood:     { label: 'Wood',     color: '#a77b52' },
  tile:     { label: 'Tile',     color: '#d7d5cf' },
  carpet:   { label: 'Carpet',   color: '#8d8a83' },
  concrete: { label: 'Concrete', color: '#9a9a98' },
  grass:    { label: 'Grass',    color: '#5c8f3e' },
  deck:     { label: 'Deck',     color: '#8b6a4c' },
  pool:     { label: 'Pool (water)', color: '#3fb6d6' },
  pavers:   { label: 'Pavers',   color: '#b8a58a' },
  gravel:   { label: 'Gravel / DG', color: '#cdb58f' },
};

export function catalogEntry(type) {
  return CATALOG[type] || CATALOG.box;
}
