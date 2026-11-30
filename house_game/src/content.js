// All the jokes and life details live here so they're easy to personalize.
// Edit freely: the game picks these up on reload.

export const GAME_TITLE = 'COLD PLUNGE CARTEL';
export const GAME_TAGLINE = 'A wellness crime saga';

// Interactions you trigger by walking up to something and pressing E.
// kind 'plunge' and 'supplements' are mini-games; 'activity' plays a short
// fade with a caption. `protocol: true` counts toward the daily protocol
// (the wellness stars in the corner).
export const ACTIONS = {
  plunge:      { kind: 'plunge',      prompt: 'Take the plunge',       protocol: true, title: 'Cold Plunge' },
  supplements: { kind: 'supplements', prompt: 'Organize the stack',    protocol: true, title: 'Supplement Stack' },
  sleep:       { kind: 'activity', prompt: 'Sleep',            protocol: true, title: 'Sleep',
                 captions: ['Slept 8h 14m. Sleep score 94. The ring is proud.', 'Mouth tape: on. Blackout curtains: sealed. Out like a light.', 'Bed at 9:30 PM. Absolute gangster behavior.'] },
  workout:     { kind: 'activity', prompt: 'Lift',             protocol: true, title: 'Workout',
                 captions: ['5x5 at a weight we will not disclose.', 'Zone 2 cardio. Could still hold a conversation. Chose not to.', 'Hit a PR. Told nobody. Posted it anyway.'] },
  sauna:       { kind: 'activity', prompt: 'Sit in the sauna', protocol: true, title: 'Sauna',
                 captions: ['20 minutes at 190°F. Heat shock proteins: activated.', 'Contrast therapy unlocked. Plunge next?', 'Sweated out at least three bad decisions.'] },
  meditate:    { kind: 'activity', prompt: 'Meditate',         protocol: false, title: 'Meditate',
                 captions: ['Ten minutes of breathwork. Saw colors.', 'Thought about nothing. Then about protein. Then nothing.'] },
  redlight:    { kind: 'activity', prompt: 'Red light therapy', protocol: false, title: 'Red Light',
                 captions: ['Mitochondria: thanked you personally.', 'Glowing like a getaway car\'s tail lights.'] },
  smoothie:    { kind: 'activity', prompt: 'Make a smoothie',  protocol: false, title: 'Smoothie',
                 captions: ['Spinach, blueberries, raw honey, a scoop of mystery powder.', 'Blended 40g of protein. The neighbors heard.'] },
  shower:      { kind: 'activity', prompt: 'Shower',           protocol: false, title: 'Shower',
                 captions: ['Ended on 30 seconds cold. Obviously.', 'Shower thought: what if the plunge was colder?'] },
  nap:         { kind: 'activity', prompt: 'Take a power nap', protocol: false, title: 'Power Nap',
                 captions: ['NSDR: 20 minutes. Felt like 2 hours.', 'Closed eyes "for a second." Woke up 40 minutes later.'] },
  tv:          { kind: 'activity', prompt: 'Watch TV',         protocol: false, title: 'TV',
                 captions: ['Watched a 3-hour longevity podcast at 2x speed.', 'One episode turned into five. Dopamine fast: failed.'] },
  work:        { kind: 'activity', prompt: 'Lock in',          protocol: false, title: 'Deep Work',
                 captions: ['Standing desk raised. Inbox zero. Briefly.', 'Two hours of deep work. Or one hour and one hour of tabs.'] },
  toilet:      { kind: 'activity', prompt: 'Use the throne',   protocol: false, title: 'Business',
                 captions: ['Fiber intake: validated.', 'Read the entire back label of the electrolyte packet.'] },
  grill:       { kind: 'activity', prompt: 'Grill',            protocol: false, title: 'Grill',
                 captions: ['Two pounds of grass-fed steak. Seed oils: none.', 'Grilled. Ate. Grilled again.'] },
  hottub:      { kind: 'activity', prompt: 'Soak',             protocol: false, title: 'Hot Tub',
                 captions: ['Hot tub is just a warm plunge. Respectfully.'] },
  car:         { kind: 'activity', prompt: 'Get in the car',   protocol: false, title: 'The Whip',
                 captions: ['Sat in the car. Remembered the plunge is at home. Got out.', 'Drove to the health food store. The cashier knows you by name.'] },
  fireplace:   { kind: 'activity', prompt: 'Light the fire',   protocol: false, title: 'Fireplace',
                 captions: ['Fire lit. Sat close enough to count as a sauna. It does not count.', 'Stared into the fire. Planned tomorrow\'s protocol.'] },
  firepit:     { kind: 'activity', prompt: 'Sit by the fire pit', protocol: false, title: 'Fire Pit',
                 captions: ['Adirondack chair, open flame, zero screens. Elite.', 'Told the boulders about your HRV. They listened.'] },
  garden:      { kind: 'activity', prompt: 'Tend the garden',  protocol: true, title: 'Garden',
                 captions: ['Harvested kale. Grounded barefoot. Touched grass, literally.', 'Organic, regenerative, and judged the neighbors\' lawn.'] },
  swim:        { kind: 'activity', prompt: 'Swim laps',        protocol: false, title: 'Pool',
                 captions: ['20 laps. Then wondered if the pool counts as a warm plunge.'] },
  note:        { kind: 'activity', prompt: 'Look',             protocol: false, title: '' },
};

// Supplement mini-game. Each bottle belongs in one bin. Add your friend's
// actual stack here.
export const SUPPLEMENT_BINS = [
  { id: 'am', label: 'AM stack', hint: 'with breakfast' },
  { id: 'pre', label: 'Pre-workout', hint: 'before the lift' },
  { id: 'pm', label: 'PM stack', hint: 'wind down' },
];

export const SUPPLEMENTS = [
  { name: 'Vitamin D3 + K2', bin: 'am', color: '#f2c94c' },
  { name: 'Omega-3', bin: 'am', color: '#f2994a' },
  { name: "Lion's Mane", bin: 'am', color: '#e0d6c3' },
  { name: 'NMN', bin: 'am', color: '#bb6bd9' },
  { name: 'Caffeine + L-Theanine', bin: 'am', color: '#6fcf97' },
  { name: 'Methylated B Complex', bin: 'am', color: '#eb5757' },
  { name: 'Creatine', bin: 'pre', color: '#ffffff' },
  { name: 'Electrolytes', bin: 'pre', color: '#56ccf2' },
  { name: 'Beta-Alanine', bin: 'pre', color: '#ff7eb6' },
  { name: 'Citrulline', bin: 'pre', color: '#27ae60' },
  { name: 'Magnesium Glycinate', bin: 'pm', color: '#9b51e0' },
  { name: 'Ashwagandha', bin: 'pm', color: '#a0785a' },
  { name: 'Glycine', bin: 'pm', color: '#d6e4f0' },
  { name: 'Melatonin (0.3 mg)', bin: 'pm', color: '#2f80ed' },
  { name: 'Zinc', bin: 'pm', color: '#828282' },
];

export const SUPPLEMENT_WRONG = [
  'Ashwagandha before a workout? Bold.',
  'That is not how the protocol works.',
  'Your biohacker group chat felt that.',
  'Wrong bin. Cortisol rising.',
];

export const PLUNGE_LINES = {
  start: ['Water: 39°F. Ego: 100°F.', 'Shoulders under. No splashing. Stay calm.'],
  bail: ['You bailed. The water won this round.', 'Got out early. Nobody saw. Probably.'],
  win: ['Full plunge. Dopamine up 250%. You are a different person now.', 'Survived. Your nervous system has filed a complaint.'],
};
