import React, { useState, useContext, useMemo, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { AuthContext } from '../context/AuthContext';

// Help & FAQs: open to everyone, signed in or not. Each reader sees the answers for what they can do
// (see groupsFor); their own role's answers come first. Signed-out visitors see only "Getting started".

const GROUPS = [
  { id: 'start', label: 'Getting started' },
  { id: 'participant', label: 'Participants' },
  { id: 'manager', label: 'Managers' },
  { id: 'admin', label: 'Centre admins' },
  { id: 'superadmin', label: 'Super Admin' },
  { id: 'ledger', label: 'Ledger' }
];

const FAQS = [
  // --- Getting started ---
  { g: 'start', q: 'What can I do on this site?', a: <>
    <p>Join yatras run by your centre, pay for them, and follow everything about the trip in one place: payments, tickets, seat allotment, expenses and reviews.</p>
    <p>Managers plan and run yatras. Centre admins look after their centre's members and accounts.</p>
  </> },
  { g: 'start', q: 'How do I sign up?', a: <ol>
    <li>Go to <strong>Login</strong> and choose to sign up.</li>
    <li>Enter your email. A one-time code (OTP) is sent to it.</li>
    <li>Fill in your name and a password of at least 8 characters, enter the code, choose whether you are a <strong>participant</strong> or a <strong>manager</strong>, and pick your <strong>centre</strong>.</li>
  </ol> },
  { g: 'start', q: "I didn't get the sign-up code.", a: <p>Check your spam or promotions folder and make sure the email address is spelled correctly. The code works for 5 minutes; after that, ask for a new one.</p> },
  { g: 'start', q: 'I forgot my password.', a: <ol>
    <li>On the <Link to="/login">Login</Link> page, press <strong>Forgot password?</strong></li>
    <li>Enter your account's email. A 6-digit code is sent to it; it works for 5 minutes.</li>
    <li>Enter the code and choose a new password of at least 8 characters.</li>
  </ol> },
  { g: 'start', q: "I didn't get the password reset code.", a: <p>Check your spam folder and that the email is the one you signed up with. You can ask for a new code after a minute. After 5 wrong tries the code stops working, so ask for a new one. If you no longer use that email, ask your centre's admin for help.</p> },
  { g: 'start', q: 'How do I find my way around?', a: <>
    <p>Use the menu on the left. On a phone, tap <strong>☰</strong> at the top to open it.</p>
    <p>The menu shows only what your role can use. You can shrink it to icons with <strong>Collapse</strong>, and switch between light and dark mode at the bottom of it.</p>
  </> },
  { g: 'start', q: 'Someone sent me a Seat Allotment link. Do I need an account?', a: <p>No. A share link opens that yatra's seat sheets view-only, without signing in. If the link stops working, the manager has turned it off or replaced it; ask them for the new one.</p> },
  { g: 'start', q: 'Can I install RupSan as an app on my phone or computer?', a: <>
    <p>Yes. It then opens from your home screen or desktop like any other app, full-screen, and always shows the latest version.</p>
    <ul>
      <li><strong>Android, or a computer with Chrome or Edge:</strong> choose <strong>Install app</strong> in the menu (or on the login page) and confirm. If you don't see it, use the browser's <strong>⋮</strong> menu › <strong>Install app</strong> (or <strong>Add to Home screen</strong>).</li>
      <li><strong>iPhone or iPad:</strong> open the site in <strong>Safari</strong>, tap the <strong>Share</strong> button, then <strong>Add to Home Screen</strong>. <strong>Install app</strong> in the menu shows these steps.</li>
    </ul>
    <p>The button disappears once the app is installed.</p>
  </> },
  { g: 'start', q: 'How do I get notifications on my phone?', a: <>
    <p>Notifications come through the <strong>RupSan Android app</strong>. After you log in, the app asks once to allow notifications; tap <strong>Allow</strong>. You can check they're working with <strong>Profile › Notifications › Send a test notification</strong>.</p>
    <p>You're told when something needs you or changes for you: your enrolment is approved, a manager changes what you owe or records a payment, your expense request is sent back, accepted or settled. Managers hear about new enrolments and expense requests, and admins about verification and manager requests. Tapping a notification opens that page.</p>
    <p>To stop them, log out of the app, or turn them off in your phone's <strong>Settings › Apps › RupSan › Notifications</strong>. Emails are still sent as before.</p>
  </> },

  // --- Participants ---
  { g: 'participant', q: "Why can't I enrol in a yatra?", a: <>
    <p>You need to be <strong>verified</strong> by your centre's admin first. On <Link to="/profile">My Profile</Link>:</p>
    <ol>
      <li>Add your phone number, choose your centre, and upload a photo of your Aadhaar card.</li>
      <li>Press <strong>Request verification</strong>.</li>
    </ol>
    <p>Your admin checks the details and verifies you. If you later change your centre or Aadhaar photo, you need verifying again.</p>
  </> },
  { g: 'participant', q: 'Who can see my Aadhaar card?', a: <p>Only admins, and only through a link that expires shortly after it's opened. It is stored privately and isn't shown to managers or other participants.</p> },
  { g: 'participant', q: 'How do I enrol in a yatra?', a: <ol>
    <li>Open the yatra from your <Link to="/">Dashboard</Link>.</li>
    <li>Press <strong>Enroll in Yatra</strong> and add your payment reference and, if you have one, a screenshot of the payment.</li>
    <li>Your enrolment shows as <strong>pending</strong> until one of the yatra's managers approves it. They get an email when you enrol.</li>
  </ol> },
  { g: 'participant', q: "Why don't I see a yatra my friend can see?", a: <p>Each yatra is shown to the centres its managers choose. If it isn't shared with your centre, it won't appear for you. Check that the right centre is set on your profile.</p> },
  { g: 'participant', q: 'How much do I still have to pay?', a: <p>Once your enrolment is approved, the yatra page shows <strong>My Payment Summary</strong>: the total amount, what you've paid and what's left. The managers record your payments. If the yatra's fee changes, your total changes with it, unless a manager has set a special amount for you.</p> },
  { g: 'participant', q: 'Where do I find my train seat?', a: <ol>
    <li>Open the yatra and choose the <strong>Seat Allotment &amp; Itinerary</strong> tab, then <strong>Seat allotment</strong>. It appears once your enrolment is approved.</li>
    <li>Pick your journey from the <strong>Journey</strong> list, for example <em>12167.LTT-&gt;BSB</em>.</li>
    <li>Type your name in the search box. <strong>Allotted to</strong> shows whose seat it is; the coach, seat and berth are in the next columns.</li>
  </ol> },
  { g: 'participant', q: "Where's the plan for each day?", a: <p>Open the <strong>Seat Allotment &amp; Itinerary</strong> tab and choose <strong>Itinerary</strong>. It lists each day of the yatra: the trains (with departure and arrival times, taken from the tickets) and whatever else the managers have planned, such as stays and darshan.</p> },
  { g: 'participant', q: 'Which service am I doing?', a: <p>Open the <strong>Services</strong> tab on the yatra. It's one table: each service with the devotees on it and its details. Your name is highlighted, and the services you're on are listed at the top. Click a service to see its own sheet.</p> },
  { g: 'participant', q: 'I paid for something during the yatra. How do I get it back?', a: <>
    <p>Open the <strong>Expense Requests</strong> tab on the yatra and add a request with the amount, a category and, ideally, a photo or PDF of the receipt. Your request then goes through these stages:</p>
    <ul>
      <li><strong>Under review</strong>: the managers are looking at it. You can withdraw it at this stage.</li>
      <li><strong>Sent back</strong>: a manager has a question. Read their comment, then use <strong>Edit &amp; resubmit</strong>.</li>
      <li><strong>Accepted</strong>: approved, waiting to be paid.</li>
      <li><strong>Settled</strong>: paid. It now appears in the yatra's expenses with your name on it.</li>
    </ul>
  </> },
  { g: 'participant', q: 'How do I leave a review?', a: <p>After your enrolment is approved, open the yatra's <strong>Reviews</strong> tab, choose a rating and write a few words. You can leave one review per yatra and change it later. Past trips are listed under <Link to="/previous-yatras">Previous Yatras</Link>.</p> },
  { g: 'participant', q: 'Can I help manage a yatra?', a: <p>Yes. On <Link to="/profile">My Profile</Link>, under <strong>Manager access</strong>, ask for temporary manager access, say why and for how long. Your centre's admins decide. You can end the access yourself at any time.</p> },

  // --- Managers ---
  { g: 'manager', q: 'My manager account says it is waiting for approval.', a: <p>New manager accounts are approved by the admin of the centre you chose. Until then you can sign in, but you can't create or run yatras.</p> },
  { g: 'manager', q: 'How do I create a yatra?', a: <p>Go to <Link to="/yatra-management">Yatra Management</Link> and create one with its dates, destination and registration fee. Choose which centres can see it. Only people from those centres will find it and can enrol.</p> },
  { g: 'manager', q: 'How do I approve enrolments and record payments?', a: <>
    <p>Pending enrolments are on the yatra's <strong>Requests</strong> tab, with the payment reference and screenshot. Approve or reject each one. New requests appear on their own within about 30 seconds, without reloading: the tab shows how many are waiting, <strong>Yatra Management</strong> in the menu shows the total for the active yatras you manage or co-manage, each yatra card there shows its own count, and a short notice pops up.</p>
    <p>Approved people move to the <strong>Registrations Log</strong>, where you record what they've paid. Totals above the table show the total to be collected, what's been collected (online, cash and both together) and what's still to be collected. You can also set a different amount for someone, such as a discount. To add someone who enrolled in person, use <strong>+ Add entry</strong>, find their account and fill in the amounts. If someone drops out, use <strong>⋯ › Delete registration</strong> on their row to remove them; they can enrol again later.</p>
    <p>If you change the registration fee, everyone's amount updates, except people you gave a special amount to.</p>
  </> },
  { g: 'manager', q: 'Can I share a yatra with another manager or hand it over?', a: <p>Yes. On the yatra page, press <strong>Managers</strong>. You can invite another manager of your centre to <strong>share</strong> the yatra (you both manage it) or <strong>hand it over</strong> (they become the main manager). They have to accept. Your centre's admin can also assign managers.</p> },
  { g: 'manager', q: 'How do I record the yatra\'s expenses?', a: <>
    <p>Use the <strong>Expenses</strong> tab. Each expense has a name, amount, category, and optionally a description, a remark and a payment proof (photo or PDF). The app remembers who recorded it and when.</p>
    <p>Filter by one or more categories, or turn on <strong>Group by category</strong> to see a subtotal for each. The total follows what's shown.</p>
  </> },
  { g: 'manager', q: 'How do I handle expense requests from participants?', a: <>
    <p>The <strong>Expense Requests</strong> tab shows a count of requests waiting for you. For each one:</p>
    <ul>
      <li><strong>Send back</strong> with a comment if something is missing or wrong. The participant can fix it and resubmit.</li>
      <li><strong>Accept</strong> if it's correct. It stays in Expense Requests as Accepted.</li>
      <li><strong>Mark settled</strong> once it's paid. It then moves into Expenses, recorded under the participant's name.</li>
    </ul>
    <p>Use the filters to see requests by status, category or person.</p>
  </> },
  { g: 'manager', q: 'How do I add train tickets?', a: <>
    <p>On the <strong>Tickets</strong> tab, press <strong>+ Add Ticket</strong> and upload the IRCTC e-ticket <strong>PDF</strong>.</p>
    <p>The app reads the train, PNR, journey, and every passenger's name with their coach, seat and berth. From and To are filled in for you if you leave them empty.</p>
    <p>The Tickets tab lists one entry per <strong>journey</strong> (train, from, to and date), made from what's read off the tickets. Each journey holds all its tickets, with their PNRs and passengers. Tickets that couldn't be read are under <strong>Not on a journey yet</strong>; fix them with <strong>⋯ › Ticket details</strong>.</p>
    <p>The fare (“Total Fare (all inclusive)”) is read off each ticket and shown in the <strong>Fare</strong> column. Each journey's heading shows what its tickets cost, and the top of the tab shows the <strong>total cost of all the tickets</strong>. For tickets added before fares were read, press <strong>Read fares</strong> there once. If a ticket has no fare printed (or was read from a picture), type it in <strong>⋯ › Ticket details</strong>.</p>
    <p>Each journey also has a <strong>Cancelled tickets</strong> box. Type the number of tickets cancelled for that journey; it saves when you press Enter or click away, and shows in the journey's heading.</p>
    <p>One PDF can hold several tickets, for example a group booked as many PNRs and saved together. Each PNR is added as its own ticket, all sharing the file.</p>
    <p>A ticket that's a picture inside the PDF (a screenshot or scan pasted in) is read straight after the upload, a few seconds per picture, but less reliably: check its names and seats, which are marked <em>Read from a picture</em>. A picture that can't be read is listed at the top of the Seat Allotment tab so you can type it in. Uploads can be up to 4 MB. Photos uploaded as image files (not PDFs) are stored but not read; type their details in with <strong>⋯ › Ticket details</strong>.</p>
  </> },
  { g: 'manager', q: "A ticket couldn't be read, or was read wrongly.", a: <p>Tickets that aren't on a seat sheet yet are listed at the top of <strong>Seat Allotment &amp; Itinerary</strong> › <strong>Seat allotment</strong>. There, <strong>Read PDF</strong> tries again and <strong>Enter details</strong> lets you type the train and passengers in. To correct a ticket that is already on a sheet, use <strong>⋯ › Ticket details</strong> on the Tickets tab. Who you allotted seats to is kept when you fix a ticket.</p> },
  { g: 'manager', q: 'How does Seat Allotment work?', a: <>
    <p>Every train journey gets its own sheet, chosen from the <strong>Journey</strong> list. Each sheet shows the train's details. The <strong>Name on ticket</strong>, <strong>Coach / Seat / Berth</strong>, <strong>Train No.</strong> and <strong>PNR</strong> columns come from the tickets.</p>
    <p>You fill in <strong>Allotted to</strong>, which works like a spreadsheet:</p>
    <ul>
      <li>Click a cell. Shift-click or drag to pick a range, Ctrl/⌘-click to pick more, or use the tick boxes (handy on phones).</li>
      <li>Start typing, or use <strong>Fill</strong>, to put the same name in every selected cell. Names of approved participants are suggested.</li>
      <li>Paste a list (one name per line, e.g. copied from Excel) to fill down. <strong>Delete</strong> clears; Ctrl/⌘+Z undoes.</li>
    </ul>
    <p>Changes save straight away. A name given more than one seat is flagged ⚑.</p>
    <p>If a seat is cancelled, select it and press <strong>Mark cancelled</strong>. It stays on the sheet, struck through and tagged <em>Cancelled</em>, and isn't counted in <em>Allotted</em>. To undo, select it and press <strong>Not cancelled</strong>. Cancelled seats also show in the CSV.</p>
    <p>To see several journeys on one sheet (say the same train booked from two stations, or the onward and return trains), press <strong>⇄ Merge journeys</strong> and tick the ones to put together. You can give the sheet a name. A merged sheet has a <strong>Journey</strong> column; press <strong>Unmerge</strong> to split it again. Seats and allotments aren't changed by merging, and the itinerary still lists each train on its own.</p>
  </> },
  { g: 'manager', q: 'Who can see and edit the seat sheet?', a: <p>Participants approved for the yatra can view it. Press <strong>🔗 Share</strong> to make a view-only link for anyone, or to let chosen participants or managers of your centre fill in Allotted to. You can replace the link or turn it off at any time.</p> },
  { g: 'manager', q: 'How is the itinerary made?', a: <>
    <p>Open <strong>Seat Allotment &amp; Itinerary</strong> and choose <strong>Itinerary</strong>. Train journeys are taken from the tickets, so they appear, change and disappear by themselves as you add, fix or delete tickets. Each shows the train, stations, departure and arrival times, class and boarding point.</p>
    <p>For everything else (stays, darshan, sightseeing, meals) press <strong>+ Add to itinerary</strong> and give the date, an optional time, what happens and where. The itinerary is grouped by date, can be downloaded as CSV, and is included in the share link.</p>
  </> },
  { g: 'manager', q: 'How do I allot services?', a: <>
    <p>Open the <strong>Services</strong> tab and press <strong>+ Add service</strong>. Give it a name (for example <em>Kitchen seva</em>) and its details. All services show in one table, like a spreadsheet: Service, Devotee 1, Devotee 2 and so on, then Details. Press <strong>+ Add</strong> in a row, or use its ⋯ menu, to add people, edit or delete it. Click a service's name to open its own sheet, where you can write notes and remove people.</p>
    <ul>
      <li><strong>+ Add people</strong>: tick people from the Registrations Log, or type other names (one per line). Any number of people can be on a service, and a person can be on several.</li>
      <li>Click a <strong>Note</strong> to write one for that person. Tick several people, or Shift-click a range, to give them all the same note or remove them.</li>
    </ul>
    <p>Approved participants can view the services and see the ones they're on.</p>
  </> },
  { g: 'manager', q: 'What is the Remark in the Registrations Log for?', a: <p>A note about that person, such as "pays the rest on arrival". Write it with <strong>Edit Details</strong>, or when adding someone with <strong>+ Add entry</strong>. Only managers see remarks; the participant doesn't.</p> },
  { g: 'manager', q: 'Where is the Delete button?', a: <p>Deleting is tucked into the <strong>⋯</strong> menu so it isn't pressed by accident. To confirm, type the word <strong>Delete</strong>. Only the yatra's main manager or the centre's admin can delete a whole yatra, and deleting can't be undone.</p> },

  // --- Centre admins ---
  { g: 'admin', q: 'Where do I approve people?', a: <p>Your <Link to="/">Dashboard</Link> lists <strong>Pending Participant Verifications</strong> (check their details and Aadhaar card, then verify), <strong>Pending Manager Approvals</strong>, and <strong>Manager Access Requests</strong> from participants who want temporary manager access. You can end temporary access early if needed. New requests appear on their own within about 30 seconds, with no need to reload: a red count shows on <strong>Dashboard</strong> in the menu, and a short notice pops up at the bottom of the screen.</p> },
  { g: 'admin', q: 'How do I manage my centre\'s members?', a: <p>The <Link to="/users">Users</Link> page lists your centre's members. If someone's details need changing beyond what they can do on their own profile, ask the Super Admin.</p> },
  { g: 'ledger', q: 'How does the Ledger work?', a: <>
    <p>The <Link to="/ledger">Ledger</Link> is your centre's account book: income and expense entries, each with a category and, if added, a payment proof. Filter them, see monthly and category summaries, and download a CSV.</p>
    <p>Each entry shows who recorded it and when, and every change is kept in the entry's history.</p>
  </> },
  { g: 'ledger', q: 'What can I do with Viewer or Editor access?', a: <ul>
    <li><strong>Viewer</strong>: see the entries and summaries, and download them.</li>
    <li><strong>Editor</strong>: also add entries, and change or delete the ones you added.</li>
    <li>Access can have an end date; after it the Ledger disappears from your menu. Ask your centre's admin if you need more time or more access.</li>
  </ul> },
  { g: 'admin', q: 'Can a deleted Ledger entry be brought back?', a: <p>Yes. Admins can see deleted entries in the Ledger and restore them. Editors can delete only the entries they added, so nothing is lost for good.</p> },
  { g: 'admin', q: 'Can someone else help keep the accounts?', a: <p>Yes. In the Ledger's <strong>Sharing</strong> tab, give a participant or manager of your centre <strong>Viewer</strong> (view only) or <strong>Editor</strong> (can add entries and change their own) access, with an end date if you want. You can remove it at any time.</p> },
  { g: 'admin', q: 'Can I run yatras too?', a: <p>Yes. Centre admins can create yatras, and can manage, assign managers to and delete any yatra of their centre.</p> },

  // --- Super Admin ---
  { g: 'superadmin', q: 'How do I add a centre?', a: <p>On <Link to="/centres">Centres</Link>, create the centre and choose its admin (plus co-admins if needed). New members pick their centre when they sign up.</p> },
  { g: 'superadmin', q: 'What else can the Super Admin do?', a: <ul>
    <li><Link to="/all-yatras">Yatras</Link>: see every yatra across all centres.</li>
    <li><Link to="/users">Users</Link>: see everyone and edit any of their details, including role, centre and verification.</li>
    <li><Link to="/ledger">Ledger</Link>: look at any centre's accounts, and assign old entries from before centre accounts to the right centre.</li>
  </ul> }
];

const groupForRole = (role) => ({ Participant: 'participant', Manager: 'manager', Admin: 'admin', SuperAdmin: 'superadmin' }[role] || 'start');

// Which groups a reader sees, their own first. Roles overlap: managers can also enrol in yatras,
// admins run yatras, and the Super Admin answers questions from everyone. Anyone given Ledger access
// gets the Ledger answers.
const groupsFor = (user) => {
  if (!user) return ['start'];
  const own = {
    Participant: ['participant'],
    Manager: ['manager', 'participant'],
    Admin: ['admin', 'ledger', 'manager'],
    SuperAdmin: ['superadmin', 'admin', 'ledger', 'manager', 'participant']
  }[user.role] || [];
  const ledger = user.accountLevel && !own.includes('ledger') ? ['ledger'] : [];
  return [...own, ...ledger, 'start'];
};

// Plain text of an answer, for search
const textOf = (node) => {
  if (node == null || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(' ');
  return textOf(node.props?.children);
};

const Help = () => {
  const { user } = useContext(AuthContext);
  const mine = user ? groupForRole(user.role) : 'start';
  const groupKey = groupsFor(user).join(',');
  const allowed = useMemo(() => groupKey.split(','), [groupKey]);
  const [group, setGroup] = useState(mine);
  const picked = useRef(false);
  // The account can load after the page opens: follow it until the reader picks a group
  useEffect(() => { if (!picked.current) setGroup(mine); }, [mine]);
  const [query, setQuery] = useState('');

  const searchable = useMemo(() => FAQS.filter(f => allowed.includes(f.g)).map(f => ({ ...f, text: `${f.q} ${textOf(f.a)}`.toLowerCase() })), [allowed]);
  const current = allowed.includes(group) ? group : allowed[0];
  const q = query.trim().toLowerCase();
  const shown = q ? searchable.filter(f => q.split(/\s+/).every(w => f.text.includes(w))) : searchable.filter(f => f.g === current);
  const labelOf = (id) => GROUPS.find(x => x.id === id).label;

  return (
    <div className="animate-fade-in help-page" style={{ padding: '24px 20px', maxWidth: '860px', margin: '0 auto' }}>
      <h1 style={{ fontSize: '2rem', marginBottom: '6px' }}>Help &amp; FAQs</h1>
      <p style={{ marginBottom: '20px' }}>Answers to common questions. {user && mine !== 'start' ? <>Showing help for <strong>{mine === 'superadmin' ? 'the Super Admin' : labelOf(mine).toLowerCase()}</strong>.</> : <>Sign in to see help for your role.</>}</p>

      <input type="search" className="input-field" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search help, e.g. “enrol”, “seat”, “refund”" aria-label="Search help" style={{ marginBottom: '14px' }} />

      {!q && allowed.length > 1 && (
        <div role="tablist" aria-label="Who the answers are for" style={{ display: 'flex', gap: '8px', flexWrap: 'wrap', marginBottom: '18px' }}>
          {allowed.map(id => GROUPS.find(gr => gr.id === id)).map(gr => (
            <button key={gr.id} type="button" role="tab" aria-selected={current === gr.id} onClick={() => { picked.current = true; setGroup(gr.id); }} className={`help-tab${current === gr.id ? ' active' : ''}`}>
              {gr.label}
            </button>
          ))}
        </div>
      )}

      {q && <p style={{ fontSize: '0.9rem', marginBottom: '12px' }}>{shown.length} answer{shown.length === 1 ? '' : 's'} for “{query.trim()}”</p>}

      <div style={{ display: 'grid', gap: '10px' }}>
        {shown.map(f => (
          <details key={f.q} className="help-item" open={Boolean(q) && shown.length <= 3}>
            <summary>
              <span>{f.q}</span>
              {q && <span className="help-tag">{labelOf(f.g)}</span>}
            </summary>
            <div className="help-answer">{f.a}</div>
          </details>
        ))}
      </div>
      {q && !shown.length && <p>Nothing matches. Try a shorter word, or browse by group after clearing the search.</p>}

      <div className="help-item" style={{ marginTop: '28px', padding: '16px 18px' }}>
        <h2 style={{ fontSize: '1.1rem', marginBottom: '6px' }}>Still stuck?</h2>
        <p>Ask your centre's admin; for a specific yatra, ask its managers (shown on the yatra page). Problems with the site itself can go to the Super Admin.</p>
      </div>
    </div>
  );
};

export default Help;
