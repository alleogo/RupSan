// What the app is busy doing (uploading a ticket, saving a yatra…), for the processing pop-up.
// api.js reports every request that changes something; the pop-up shows the oldest one still running.

let tasks = [];          // [{ id, label, after, progress, startedAt, upload }]
let nextId = 1;
const listeners = new Set();
const emit = () => listeners.forEach(fn => fn(tasks));

export const subscribe = (fn) => {
  listeners.add(fn);
  fn(tasks);
  return () => listeners.delete(fn);
};

// label: what's happening ("Uploading the ticket"); after: what happens once the file is sent ("Reading the tickets")
export const startTask = ({ label, after, upload = false }) => {
  const task = { id: nextId++, label, after, upload, progress: upload ? 0 : null, startedAt: Date.now() };
  tasks = [...tasks, task];
  emit();
  return task.id;
};

export const updateTask = (id, changes) => {
  tasks = tasks.map(t => (t.id === id ? { ...t, ...changes } : t));
  emit();
};

export const endTask = (id) => {
  tasks = tasks.filter(t => t.id !== id);
  emit();
};

// What to tell the person for a request. Requests can also pass their own text with
// { processing: 'Saving…' }, or { processing: false } to stay quiet (quick saves while typing).
const RULES = [
  // [method, path pattern, label, label once the file is sent]
  ['post', /^\/ticket\/add$/, 'Uploading the ticket', 'Reading the tickets in the PDF'],
  ['put', /^\/ticket\/[^/]+$/, 'Uploading the ticket', 'Reading the tickets in the PDF'],
  ['post', /^\/ticket\/[^/]+\/read$/, 'Reading the ticket PDF'],
  ['post', /^\/ticket\/read-new\//, 'Reading the ticket PDFs'],
  ['post', /^\/ticket\/read-fares\//, 'Reading the fares on the tickets'],
  ['put', /^\/ticket\/[^/]+\/details$/, 'Saving the ticket details'],
  ['post', /^\/registration\/register$/, 'Sending your enrolment', 'Letting the managers know'],
  ['post', /^\/registration\/[^/]+\/manual$/, 'Adding to the Registrations Log'],
  ['post', /^\/yatra$/, 'Uploading the yatra', 'Creating the yatra'],
  ['put', /^\/yatra\/[^/]+$/, 'Uploading the changes', 'Saving the yatra'],
  ['post', /^\/expense-requests\//, 'Uploading the receipt', 'Sending the request'],
  ['put', /^\/expense-requests\/item\//, 'Uploading the receipt', 'Sending the request'],
  ['post', /^\/expense\/add$/, 'Uploading the expense', 'Saving the expense'],
  ['put', /^\/expense\//, 'Uploading the expense', 'Saving the expense'],
  ['post', /^\/transaction\/add$/, 'Uploading the entry', 'Saving the entry'],
  ['put', /^\/transaction\/[^/]+$/, 'Uploading the entry', 'Saving the entry'],
  ['post', /^\/user\/aadhar-card$/, 'Uploading your Aadhaar card', 'Saving it securely'],
  ['put', /^\/settings$/, 'Uploading', 'Saving the settings'],
  ['post', /^\/auth\/login$/, 'Signing in'],
  ['post', /^\/auth\/sendotp$/, 'Sending the code to your email'],
  ['post', /^\/auth\/forgot-password$/, 'Sending the code to your email'],
  ['post', /^\/user\/email-code$/, 'Sending the code to your email'],
  ['post', /^\/auth\/register$/, 'Creating your account'],
  ['post', /^\/auth\/reset-password$/, 'Changing your password'],
  ['post', /\/bulk-delete$/, 'Deleting the entries']
];

export const describeRequest = (config) => {
  if (config.processing === false) return null;
  const method = String(config.method || 'get').toLowerCase();
  const isFile = typeof FormData !== 'undefined' && config.data instanceof FormData && [...config.data.values()].some(v => typeof Blob !== 'undefined' && v instanceof Blob);
  if (typeof config.processing === 'string') return { label: config.processing, upload: isFile };
  if (method === 'get') return null;
  const url = String(config.url || '').split('?')[0];
  const rule = RULES.find(([m, re]) => m === method && re.test(url));
  if (rule) return { label: isFile || !rule[3] ? rule[2] : rule[3], after: rule[3], upload: isFile };
  if (method === 'delete') return { label: 'Deleting' };
  return { label: isFile ? 'Uploading' : 'Saving', after: isFile ? 'Saving' : undefined, upload: isFile };
};
