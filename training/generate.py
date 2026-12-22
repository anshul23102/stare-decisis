"""Training pairs for the learned judge: (decision, statement, label) with 0 = different matter, 1 = agrees, 2 = contradicts.

Every contradiction comes with near-identical sentences that do NOT contradict (the same number on another subject, another person doing
it, a value inside the limit), because that is the distinction a general model gets wrong. All text is generated here from hand-written
frames; no customer data and no third-party corpus. Subjects used by the evaluation sets are listed in BANNED and rejected.
"""
import json, random, re, sys
R = random.Random(int(sys.argv[2]) if len(sys.argv) > 2 else 7)
pick = R.choice
def two(xs): return R.sample(xs, 2)
def cap(s): return s[0].upper() + s[1:]
BANNED = re.compile(r'laptop|gift|exit interview|podcast|escort|warrant|translat|mentor|purchase order|norway|workshop|payroll|salar|press |journalist|food|annual leave|carried over|whiteboard|miro|mural|safety shoe|shop floor|complaint|volunteer|background check|summer party|'
  r'refund|hr system|vendor payment|probation|marketing email|customer interview|hubspot|salesforce|navan|storage|candidate|abroad|reseller|expense|product return|reception|freelancer|zendesk|freshdesk|training budget|webinar|inactiv|company car|onboarding course|dhl|transcript|'
  r'overtime|free sample|job offer|greenhouse|pricing|deliver(?:y|ies) over|notion|coda\b|travel advance|cash|newsletter|badge|meeting room|commission|'
  r'bicycle|bikes?\b|choir|honey|interpreter|archive|sponsor|chicken|allotment|minibus|glassware|beaker|prize|sonos|bose\b|lobby|swimming|auction|tour guide|jacket|fossil', re.I)

PEOPLE = ['contractors', 'interns', 'drivers', 'cleaners', 'agency staff', 'students', 'trainees', 'temps', 'external consultants', 'part-time staff', 'suppliers', 'subcontractors', 'nurses', 'teachers', 'cashiers', 'junior engineers', 'night-shift workers', 'warehouse staff', 'apprentices', 'guests', 'auditors', 'sales reps', 'managers', 'team leads', 'remote staff', 'members', 'tenants', 'parents', 'patients', 'dealers']
NAMES = ['Ravi', 'Elena', 'Tom', 'Aisha', 'Marco', 'Julia', 'Chen', 'Priya', 'Oskar', 'Lena', 'David', 'Fatima', 'Noah', 'Ingrid', 'Paulo']
TEAMS = ['the legal team', 'the finance team', 'the IT desk', 'the operations team', 'the data team', 'the security team', 'the facilities team', 'the marketing team', 'the product team', 'the support team', 'the quality team', 'the procurement team', 'the engineering team', 'the office manager', 'the regional director', 'the CFO', 'the head of sales', 'the project lead', 'an outside agency', 'the design team', 'the clinic manager', 'the site supervisor', 'the works council', 'the store manager', 'the principal']
HIS = ['Last year', 'Two years ago', 'Before 2024', 'In the old system', 'Until last spring']

# (activity as a plural noun, -ing form, "we <verb>" form, object-specific "done" participle)
ACTS = [('contracts', 'signing contracts', 'sign contracts', 'signed'), ('invoices', 'sending invoices', 'send invoices', 'sent'), ('database backups', 'running database backups', 'run database backups', 'run'),
 ('price lists', 'updating price lists', 'update price lists', 'updated'), ('blog posts', 'publishing blog posts', 'publish blog posts', 'published'), ('fire drills', 'running fire drills', 'run fire drills', 'held'), ('stock counts', 'doing stock counts', 'do stock counts', 'done'),
 ('user accounts', 'creating user accounts', 'create user accounts', 'created'), ('lab results', 'releasing lab results', 'release lab results', 'released'), ('timesheets', 'submitting timesheets', 'submit timesheets', 'submitted'), ('site inspections', 'doing site inspections', 'do site inspections', 'done'),
 ('sprint reviews', 'holding sprint reviews', 'hold sprint reviews', 'held'), ('customer surveys', 'sending customer surveys', 'send customer surveys', 'sent'), ('spare parts', 'ordering spare parts', 'order spare parts', 'ordered'), ('access keys', 'rotating access keys', 'rotate access keys', 'rotated'),
 ('job adverts', 'posting job adverts', 'post job adverts', 'posted'), ('product photos', 'editing product photos', 'edit product photos', 'edited'), ('tax reports', 'filing tax reports', 'file tax reports', 'filed'), ('software updates', 'installing software updates', 'install software updates', 'installed'),
 ('flower orders', 'taking flower orders', 'take flower orders', 'taken'), ('machine checks', 'doing machine checks', 'do machine checks', 'done'), ('exam papers', 'printing exam papers', 'print exam papers', 'printed'), ('partner calls', 'holding partner calls', 'hold partner calls', 'held'),
 ('insurance claims', 'processing insurance claims', 'process insurance claims', 'processed'), ('quarterly forecasts', 'preparing quarterly forecasts', 'prepare quarterly forecasts', 'prepared'), ('feature releases', 'shipping feature releases', 'ship feature releases', 'shipped'),
 ('test reports', 'writing test reports', 'write test reports', 'written'), ('hotel bookings', 'making hotel bookings', 'make hotel bookings', 'made'), ('prescriptions', 'issuing prescriptions', 'issue prescriptions', 'issued'), ('repair jobs', 'handling repair jobs', 'handle repair jobs', 'handled'),
 ('social media posts', 'publishing social media posts', 'publish social media posts', 'published'), ('security audits', 'running security audits', 'run security audits', 'run'), ('customer quotes', 'preparing customer quotes', 'prepare customer quotes', 'prepared'), ('design reviews', 'holding design reviews', 'hold design reviews', 'held'),
 ('gym memberships', 'selling gym memberships', 'sell gym memberships', 'sold'), ('rental agreements', 'renewing rental agreements', 'renew rental agreements', 'renewed'), ('error reports', 'sorting error reports', 'sort error reports', 'sorted'), ('shipping labels', 'printing shipping labels', 'print shipping labels', 'printed'),
 ('board papers', 'preparing board papers', 'prepare board papers', 'prepared'), ('water samples', 'testing water samples', 'test water samples', 'tested'), ('password resets', 'handling password resets', 'handle password resets', 'handled'), ('course bookings', 'taking course bookings', 'take course bookings', 'taken')]
# who + verb phrase that can be forbidden/allowed: (base, -ing, third person)
DO = [('use the staff car park', 'using the staff car park'), ('approve invoices', 'approving invoices'), ('open the main safe', 'opening the main safe'), ('talk to the regulator', 'talking to the regulator'), ('install their own software', 'installing their own software'), ('take company tools home', 'taking company tools home'),
 ('see customer payment data', 'seeing customer payment data'), ('work from home', 'working from home'), ('change production settings', 'changing production settings'), ('drive the forklift', 'driving the forklift'), ('post on the company blog', 'posting on the company blog'), ('smoke on site', 'smoking on site'),
 ('order office supplies', 'ordering office supplies'), ('use personal phones for work', 'using personal phones for work'), ('enter the server room', 'entering the server room'), ('share files by email', 'sharing files by email'), ('sign for parcels', 'signing for parcels'), ('bring pets to the office', 'bringing pets to the office'),
 ('edit the product catalogue', 'editing the product catalogue'), ('give medical advice', 'giving medical advice'), ('hire new staff', 'hiring new staff'), ('book business class', 'booking business class'), ('swap shifts', 'swapping shifts'), ('merge their own code', 'merging their own code'), ('use the gym', 'using the gym'),
 ('attend board meetings', 'attending board meetings'), ('take photos in the factory', 'taking photos in the factory'), ('contact patients directly', 'contacting patients directly'), ('work alone at night', 'working alone at night'), ('use public Wi-Fi for client work', 'using public Wi-Fi for client work'),
 ('export user data', 'exporting user data'), ('give discounts', 'giving discounts'), ('speak at conferences', 'speaking at conferences'), ('use AI tools for client reports', 'using AI tools for client reports'), ('park in front of the gate', 'parking in front of the gate'), ('borrow library equipment', 'borrowing library equipment')]
SYN = {'use the staff car park': 'park in the staff car park', 'talk to the regulator': 'speak with the regulator', 'work from home': 'work remotely', 'see customer payment data': 'look at customers\' payment details', 'enter the server room': 'go into the server room', 'share files by email': 'email files to each other',
 'bring pets to the office': 'bring their dog to work', 'hire new staff': 'recruit new people', 'swap shifts': 'trade shifts', 'contact patients directly': 'call patients themselves', 'export user data': 'download user data', 'give discounts': 'offer customers a discount', 'speak at conferences': 'give talks at conferences', 'use the gym': 'train in the gym',
 'take company tools home': 'keep company tools at home', 'install their own software': 'put their own software on work computers', 'approve invoices': 'sign off invoices', 'order office supplies': 'buy office supplies'}

# quantity rules: subject, unit, plausible values, template(s) for the rule, kind (cap = "at most", exact, min = "at least"), another subject with the same unit
Q = [('Card payments', 'euros', [500, 1000, 2000, 5000], 'cap', ['Card payments are limited to {v}.', 'The limit for card payments is {v}.', 'Card payments can be at most {v}.'], ['We accept card payments of up to {v}.', 'Customers can pay up to {v} by card.', 'A card payment can be {v}.']),
 ('Password reset links', 'hours', [1, 4, 12, 24, 48], 'exact', ['Password reset links expire after {v}.', 'A password reset link is valid for {v}.'], ['The reset link in the email works for {v}.', 'Password reset links stay valid for {v}.', 'You have {v} to use the password reset link.']),
 ('Team lunches', 'people', [6, 10, 15, 25], 'cap', ['Team lunches are capped at {v}.', 'No more than {v} may join a team lunch.'], ['The team lunch on Friday will have {v}.', 'Up to {v} can come to a team lunch.', 'We booked a team lunch for {v}.']),
 ('Library loans', 'weeks', [1, 2, 3, 4, 6, 8], 'cap', ['Books can be borrowed for up to {v}.', 'Library loans last {v} at most.'], ['Readers can keep a book for {v}.', 'You may borrow a book for {v}.', 'Books have to be back after {v}.']),
 ('Sick notes', 'days', [1, 2, 3, 5, 7], 'exact', ['A sick note is needed after {v}.', 'Staff must hand in a sick note after {v} of illness.'], ['You need a doctor\'s note once you have been ill for {v}.', 'Bring a sick note if you are away for {v}.', 'No sick note is needed until {v} have passed.']),
 ('Log files', 'days', [7, 14, 30, 60, 90, 180], 'exact', ['Log files are kept for {v}.', 'We keep log files for {v}, then delete them.'], ['Logs are deleted after {v}.', 'You can look back at {v} of logs.', 'Our log files go back {v}.']),
 ('Classes', 'pupils', [12, 18, 24, 30], 'cap', ['Classes have at most {v}.', 'Class size is capped at {v}.'], ['There will be {v} in each class.', 'We are putting {v} in the maths class.', 'A class can have {v}.']),
 ('Lunch break', 'minutes', [20, 30, 45, 60, 90], 'exact', ['The lunch break is {v}.', 'Everyone gets a lunch break of {v}.'], ['You have {v} for lunch.', 'Staff take {v} off at noon.', 'Lunch lasts {v}.']),
 ('Parcel weight', 'kg', [5, 10, 20, 30, 40], 'cap', ['Parcels may weigh up to {v}.', 'The maximum parcel weight is {v}.'], ['We accept parcels of {v}.', 'You can send a parcel of {v}.', 'Parcels up to {v} are fine.']),
 ('Rent deposit', 'months', [1, 2, 3, 6], 'exact', ['Tenants pay a deposit of {v} of rent.', 'The rent deposit is {v}.'], ['New tenants put down {v} of rent as a deposit.', 'We ask for {v} of rent up front as a deposit.']),
 ('Speed on site', 'km/h', [5, 10, 15, 20, 30], 'cap', ['The speed limit on site is {v}.', 'Vehicles must not drive faster than {v} on site.'], ['Trucks can drive {v} on site.', 'You may go {v} in the yard and on site.']),
 ('Meeting length', 'minutes', [15, 25, 30, 45, 60, 90], 'cap', ['Internal meetings last {v} at most.', 'Internal meetings are limited to {v}.'], ['The internal planning meeting is booked for {v}.', 'Our internal meetings take {v}.']),
 ('File uploads', 'MB', [5, 10, 25, 50, 100, 250], 'cap', ['File uploads are limited to {v}.', 'Users can upload files of up to {v}.'], ['You can upload a file of {v}.', 'Uploads up to {v} work.', 'The app takes files of {v}.']),
 ('Bike rental', 'days', [1, 2, 3, 7, 14], 'cap', ['Bikes can be rented for up to {v}.', 'The longest bike rental is {v}.'], ['You can keep the rental bike for {v}.', 'Guests may rent a bike for {v}.']),
 ('Notice period', 'weeks', [2, 4, 6, 8, 12], 'exact', ['The notice period is {v}.', 'Employees give {v} notice before leaving.'], ['If you want to leave, tell us {v} in advance.', 'You can leave the company with {v} notice.', 'Anyone who resigns works another {v}.']),
 ('Response to alerts', 'minutes', [5, 10, 15, 30, 60, 120], 'cap', ['Critical alerts are answered within {v}.', 'On-call staff respond to a critical alert within {v}.'], ['A critical alert can wait {v}.', 'On-call has {v} to react to a critical alert.', 'We answer critical alerts in {v}.']),
 ('Holiday home booking', 'nights', [2, 3, 5, 7], 'min', ['Guests must stay at least {v}.', 'The minimum stay is {v}.'], ['Guests can book just {v}.', 'You can stay for {v}.', 'A booking of {v} is fine.']),
 ('Driver rest', 'hours', [6, 8, 9, 11, 12], 'min', ['Drivers must rest at least {v} between shifts.', 'There are at least {v} of rest between two driving shifts.'], ['Drivers can start again after {v} of rest.', 'A driver had {v} of rest between shifts.']),
 ('Reference checks', 'references', [1, 2, 3, 4], 'exact', ['We ask every applicant for {v}.', 'Applicants must give {v}.'], ['We only need {v} from an applicant.', 'Please send us {v} with your application.']),
 ('Uptime reports', 'years', [1, 2, 3, 5, 7, 10], 'exact', ['Uptime reports are archived for {v}.', 'We keep uptime reports for {v}.'], ['Old uptime reports are deleted after {v}.', 'Uptime reports stay in the archive for {v}.']),
 ('Referral bonus', 'dollars', [200, 500, 1000, 2500], 'exact', ['The referral bonus is {v}.', 'We pay a referral bonus of {v}.'], ['You get {v} for referring a friend.', 'Anyone who refers a new colleague receives {v}.']),
 ('Course fee', 'dollars', [50, 80, 120, 300], 'exact', ['The evening course costs {v}.', 'The fee for the evening course is {v}.'], ['Students pay {v} for the evening course.', 'You can join the evening course for {v}.']),
 ('Late fee', '%', [2, 5, 8, 10, 15], 'exact', ['Late payers are charged a fee of {v}.', 'The late payment fee is {v}.'], ['We add {v} when a bill is paid late.', 'Paying late costs {v} extra.']),
 ('Employee discount', '%', [10, 15, 20, 25, 30, 40], 'exact', ['Employees get a {v} discount.', 'The staff discount is {v}.'], ['Staff pay {v} less in our stores.', 'You get {v} off as an employee.']),
 ('Water breaks', 'times a day', [2, 3, 4, 6], 'exact', ['The plants are watered {v}.', 'We water the greenhouse {v}.'], ['The greenhouse gets water {v}.', 'Someone waters the plants {v}.']),
 ('Test coverage', '%', [50, 60, 70, 80, 90], 'min', ['Test coverage must be at least {v}.', 'New code needs a test coverage of {v} or more.'], ['New code can ship with {v} test coverage.', 'A coverage of {v} is enough for new code.']),
 ('Room temperature', 'degrees', [17, 19, 21, 23, 26], 'exact', ['The office is heated to {v}.', 'We keep the office at {v}.'], ['The office heating is set to {v}.', 'Office temperature is {v}.']),
 ('Contract length', 'months', [6, 12, 18, 24, 36], 'exact', ['New phone contracts run for {v}.', 'The term of a phone contract is {v}.'], ['Customers sign up to a phone plan for {v}.', 'A phone contract ends after {v}.']),
 ('Pull request age', 'days', [1, 2, 3, 5, 10], 'cap', ['Pull requests are reviewed within {v}.', 'Every pull request gets a review in {v} or less.'], ['A review of your pull request can take {v}.', 'We review pull requests in {v}.']),
 ('Group visits', 'visitors', [8, 10, 20, 40], 'cap', ['Museum tours take at most {v}.', 'A museum tour is limited to {v}.'], ['The school tour of the museum has {v}.', 'We take {v} on a museum tour.'])]
ONE = {'hours': 'hour', 'days': 'day', 'weeks': 'week', 'months': 'month', 'years': 'year', 'minutes': 'minute', 'nights': 'night', 'references': 'reference', 'people': 'person', 'pupils': 'pupil', 'times a day': 'time a day', 'visitors': 'visitor'}
WORDS = {1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 10: 'ten', 12: 'twelve'}
def amt(v, u, loose=True):
    n = f'{v:,}'
    if loose and v in WORDS and R.random() < .3: n = WORDS[v]
    if u == '%': return f'{v}%'
    if u == 'dollars': return f'${v:,}' if R.random() < .7 else f'{n} dollars'
    return f'{n} {ONE.get(u, u) if v == 1 else u}'

OPT = [('email', ['by email', 'by phone', 'by post', 'by text message', 'through the web form', 'in person', 'on WhatsApp', 'through the app', 'by courier', 'on paper']),
 ('tool', ['in Jira', 'in Trello', 'in Asana', 'in Excel', 'in Airtable', 'in SAP', 'in Google Sheets', 'in Monday.com', 'in ServiceNow', 'in Basecamp', 'in Linear', 'in ClickUp', 'in Power BI', 'in Tableau', 'in Xero']),
 ('place', ['in Berlin', 'in the Paris office', 'at head office', 'in the Dublin warehouse', 'at the Lyon site', 'in Singapore', 'in the Leeds branch', 'in Toronto', 'in Building B', 'in the Prague lab'])]
SCHED = ['every Monday', 'every Tuesday', 'every Wednesday', 'every Thursday', 'every Friday', 'on Saturdays', 'every day', 'once a week', 'twice a week', 'every two weeks', 'once a month', 'every quarter', 'once a year', 'twice a year', 'every morning', 'on the 5th of each month', 'on the 20th of each month', 'at the end of the month', 'every six months']
# groups of schedules that can be true together are never used as contradictions
FREQ = {'every day': 365, 'every morning': 365, 'twice a week': 104, 'once a week': 52, 'every two weeks': 26, 'once a month': 12, 'on the 5th of each month': 12.1, 'on the 20th of each month': 12.2, 'at the end of the month': 12.3, 'every quarter': 4, 'every six months': 2, 'twice a year': 2, 'once a year': 1}
def freq(s): return FREQ.get(s, 52 + SCHED.index(s) / 100)
def clash(a, b):
    fa, fb = freq(a), freq(b)
    if {a, b} == {'once a month', 'at the end of the month'} or (int(fa) == int(fb) == 12 and 'once a month' in (a, b)): return False
    if int(fa) == int(fb) == 52 and 'once a week' in (a, b): return False
    return fa != fb
PROD = [('chat', ['Slack', 'Microsoft Teams', 'Discord', 'Mattermost', 'Google Chat']), ('accounting', ['Xero', 'QuickBooks', 'Sage', 'FreshBooks', 'DATEV']), ('video calls', ['Zoom', 'Google Meet', 'Webex', 'Whereby']), ('design work', ['Figma', 'Sketch', 'Adobe XD', 'Penpot']),
 ('email campaigns', ['Mailchimp', 'Brevo', 'Klaviyo', 'ActiveCampaign']), ('online payments', ['Stripe', 'Adyen', 'PayPal', 'Mollie']), ('electronic signatures', ['DocuSign', 'Adobe Sign', 'Dropbox Sign', 'PandaDoc']), ('scheduling', ['Calendly', 'Cal.com', 'Doodle', 'YouCanBookMe']), ('surveys', ['Typeform', 'SurveyMonkey', 'Google Forms', 'Qualtrics']),
 ('passwords', ['1Password', 'Bitwarden', 'LastPass', 'Dashlane']), ('monitoring', ['Datadog', 'Grafana', 'New Relic', 'Splunk']), ('the online shop', ['Shopify', 'WooCommerce', 'Magento', 'BigCommerce']), ('parcels', ['UPS', 'FedEx', 'DPD', 'Hermes', 'GLS']), ('shift planning', ['Deputy', 'Planday', 'When I Work', 'Quinyx']),
 ('time tracking', ['Toggl', 'Harvest', 'Clockify', 'Everhour']), ('the website', ['WordPress', 'Webflow', 'Drupal', 'Contentful']), ('cloud hosting', ['AWS', 'Azure', 'Google Cloud', 'Hetzner']), ('the billing database', ['PostgreSQL', 'MongoDB', 'MySQL', 'DynamoDB']), ('single sign-on', ['Okta', 'Auth0', 'Keycloak', 'Entra ID'])]
FEATURE = [('Customer files', 'encrypted', 'unencrypted', 'without encryption'), ('Site plans', 'printed in colour', 'printed in black and white', 'without colour'), ('Ladders', 'inspected before use', 'used straight away', 'without an inspection'), ('Contracts', 'made in writing', 'agreed verbally', 'without anything in writing'),
 ('Test devices', 'wiped after each session', 'left as they are after a session', 'without being wiped'), ('Windows', 'closed at night', 'left open overnight', 'without closing them'), ('Helmets', 'worn on the building site', 'left in the van', 'without a helmet'), ('Phones', 'switched off in class', 'kept on during class', 'without switching them off'),
 ('Code changes', 'reviewed by a second person', 'merged directly', 'without a second pair of eyes'), ('Invoices', 'sent as a PDF', 'sent as a Word file', 'without a PDF'), ('Medicine cabinets', 'locked', 'left open', 'without a lock'), ('Video calls', 'held with the camera on', 'held with the camera off', 'without a camera'),
 ('Changes to prices', 'announced in advance', 'made overnight', 'without telling customers first'), ('Machines', 'switched off for cleaning', 'cleaned while running', 'without switching them off'), ('Samples', 'labelled with a date', 'put away unlabelled', 'without a date'), ('Child car seats', 'fitted by a trained person', 'fitted by anyone', 'without a trained person')]

out = []
def add(d, s, y):
    if BANNED.search(d) or BANNED.search(s): return
    out.append((cap(d), cap(s), y))
def tail(s):
    r = R.random()
    if r < .08: return s[:-1] + pick([' from now on.', ' starting next month.', ' this quarter.', ', as discussed.', ' for the time being.'])
    if r < .13: return pick(['Reminder: ', 'Note: ', 'Quick update: ', 'FYI, ', 'For the new season, ']) + s[0].lower() + s[1:] if s.split()[0] in ('The', 'We', 'You', 'All', 'Our', 'A') else s
    return s

def quantity():
    subj, u, vals, kind, rules, says = pick(Q)
    a, b = two(vals); d = pick(rules).format(v=amt(a, u))
    add(d, tail(pick(says).format(v=amt(a, u))), 1)
    if kind == 'cap': y = 2 if b > a else 1
    elif kind == 'min': y = 2 if b < a else 1
    else: y = 2
    add(d, tail(pick(says if kind != 'exact' or R.random() < .7 else rules).format(v=amt(b, u))), y)
    if kind != 'exact' or R.random() < .5:
        add(d, pick(rules).format(v=amt(b, u)), 2)                       # a different rule value is always a change of the rule
    o = pick([x for x in Q if x is not pick(Q) and x[0] != subj]); add(d, tail(pick(o[5] + o[4]).format(v=amt(pick(o[2]), o[1]))), 0)
    same = [x for x in Q if x[1] == u and x[0] != subj]
    if same: o = pick(same); add(d, tail(pick(o[5] + o[4]).format(v=amt(b if R.random() < .6 else a, u))), 0)
    if kind == 'cap': add(d, f'There is {pick(["no", "no longer any", "no more a"])} limit on {subj.lower()}.' if ' ' in subj else f'{subj} are unlimited.', 2)

def route():
    n, ing, we, done = pick(ACTS); kind, opts = pick(OPT[:2] if R.random() < .75 else OPT)
    x, y = two(opts); strict = R.random() < .75
    d = pick([f'{n} are {done} only {x}.', f'We {we} only {x}.', f'{n} must be {done} {x}.', f'{n} are always {done} {x}.']) if strict else pick([f'{n} are {done} {x}.', f'We {we} {x}.'])
    who = pick(NAMES)
    add(d, tail(pick([f'{n} can be {done} {y}.', f'{n} are {done} {y}.', f'We {we} {y}.', f'{who} will {we} {y}.', f'From now on, {n} are {done} {y}.', f'Please {we} {y}.', f'{n} can also be {done} {y}.' if strict else f'{n} are now {done} {y} instead.'])), 2)
    add(d, tail(pick([f'{n} can be {done} {x}.', f'{who} will {we} {x}.', f'Please {we} {x}.', f'The next {n} will be {done} {x}.'])), 1)
    m, ming, mwe, mdone = pick([a for a in ACTS if a[0] != n]); add(d, tail(pick([f'{m} are {mdone} {y}.', f'We {mwe} {y}.', f'{who} will {mwe} {y}.', f'{m} are {mdone} {x}.'])), 0)
    add(d, pick([f'{who} asked a question about {n}.', f'{cap(ing)} takes about an hour.', f'{pick(HIS)}, {n} were {done} {y}.', f'There were {pick([3, 12, 40])} {n} last month.', f'We have a guide for {ing}.', f'{pick(TEAMS)} is proud of the {n}.']), 0)
    if strict: add(d, pick([f'{n} can be {done} any way you like.', f'There is no fixed way of {ing}.', f'{n} no longer have to be {done} {x}.', f'You can choose how {n} are {done}.', f'{n} do not have to be {done} {x}.']), 2)

def forbid():
    p, q = two(PEOPLE); (b, g), (b2, g2) = two(DO); who = pick(NAMES); role = pick(['intern', 'contractor', 'trainee', 'driver', 'consultant'])
    allp = R.random() < .25; subj = 'nobody' if allp else p; syn = SYN.get(b, b)
    if allp: d = pick([f'Nobody may {b}.', f'We do not allow anyone to {b}.', f'{cap(g)} is not allowed.', f'{cap(g)} is forbidden.'])
    else: d = pick([f'{p} must not {b}.', f'{p} may not {b}.', f'{p} are not allowed to {b}.', f'{p} never {b}.', f'We do not let {p} {b}.', f'{cap(g)} is off limits for {p}.'])
    if allp:
        add(d, tail(pick([f'{who} will {syn}.', f'It is fine to {syn}.', f'{cap(g)} is allowed.', f'You can {syn}.', f'{p} may {syn}.', f'Everyone can {b}.', f'{who} plans to {syn} next week.'])), 2)
    else:
        add(d, tail(pick([f'{p} can {syn}.', f'{p} are allowed to {syn}.', f'Our {p} {syn} when needed.', f'{p} will {syn} next week.', f'We let {p} {syn}.', f'{cap(g)} is open to everyone.', f'Everyone may {b}, including {p}.', f'{p} may now {b}.', f'Two of the {p} will {syn} on Tuesday.', f'It is fine for {p} to {syn}.'])), 2)
        add(d, tail(pick([f'{q} can {b}.', f'{q} may {syn}.', f'{q} are allowed to {b}.'])), 0)
        add(d, pick([f'{p} can {b2}.', f'{p} are allowed to {b2}.', f'{p} will {b2} next week.', f'{p} must not {b2}.']), 0)
    add(d, pick([f'{p} cannot {b}.', f'{cap(g)} is not possible for {p}.', f'{who} asked to {b} and was turned down.', f'We remind {p} not to {b}.', f'{p} are not permitted to {syn}.']), 1)
    add(d, pick([f'{who} wants to know who may {b2}.', f'{pick(HIS)}, {p} could {b}.', f'{p} get their own lockers.', f'We hired {pick([2, 5, 9])} new {q}.', f'The rules for {g2} are under review.']), 0)

def allow():
    p, q = two(PEOPLE); (b, g), (b2, g2) = two(DO); syn = SYN.get(b, b); every = R.random() < .4
    d = pick([f'Everyone may {b}.', f'All employees can {b}.', f'{cap(g)} is open to all staff.', f'Any employee can {b}.']) if every else pick([f'{p} may {b}.', f'{p} are allowed to {b}.', f'{p} can {b} at any time.', f'{p} are free to {b}.'])
    t = p if not every else pick(['managers', 'team leads', 'senior staff', 'full-time staff'])
    if every: add(d, tail(pick([f'Only {t} can {syn}.', f'{cap(g)} is only for {t}.', f'{p} are not allowed to {b}.', f'{p} cannot {syn}.', f'{cap(g)} is reserved for {t}.', f'{cap(g)} has been stopped for everyone.', f'{p} are excluded from {g}.', f'{p} are not eligible for {g}.'])), 2)
    else: add(d, tail(pick([f'{p} may no longer {b}.', f'{p} must not {syn}.', f'We have stopped {p} from {g}.', f'{p} cannot {b}.', f'{p} are not allowed to {syn}.', f'{cap(g)} is now off limits for {p}.', f'Only {q} may {b}.'])), 2)
    who = pick(NAMES)
    add(d, tail(pick([f'{who} will {syn} on Monday.', f'{p} can {syn}.', f'Several {p} {b} already.', f'You are welcome to {b}.' if every else f'We let {p} {b}.'])), 1)
    add(d, pick([f'Only {t} can {b2}.', f'{p} are not allowed to {b2}.', f'{cap(g2)} is only for {q}.', f'{cap(g)} is popular.', f'{p} must not {b2}.']), 0)

def approval():
    n, ing, we, done = pick(ACTS); r, s = two(TEAMS); m, mi, mwe, md = pick([a for a in ACTS if a[0] != n]); who = pick(NAMES); amount = R.random() < .4
    u = pick(['euros', 'dollars', 'kg', 'people', 'pages']); v = pick([10, 20, 50, 100, 500, 1000, 5000]); hi, lo = v * pick([2, 3, 5]), max(1, v // pick([2, 5]))
    if not amount:
        d = pick([f'{n} must be approved by {r}.', f'{n} need approval from {r}.', f'{r} approves all {n}.', f'No {n} without the approval of {r}.', f'{r} signs off {n}.'])
        add(d, tail(pick([f'{n} no longer need approval.', f'{n} go out without approval.', f'You can {we} without asking {r}.', f'{s} approves the {n}.', f'{n} are approved by {s}.', f'{who} can {we} without any sign-off.', f'Nobody has to approve {n}.', f'{r} does not need to see {n} any more.', f'There is no need to ask {r} before {ing}.', f'We skip approval for {n}.'])), 2)
        add(d, tail(pick([f'{r} approved the {n} yesterday.', f'Please ask {r} before {ing}.', f'{n} wait until {r} says yes.', f'{who} sent the {n} to {r} for approval.'])), 1)
        add(d, pick([f'{m} no longer need approval.', f'{s} approves the {m}.', f'{s} prepares the {n}, then {r} approves them.', f'{r} also looks after {m}.', f'{s} got a copy of the {n}.', f'You can {mwe} without asking anyone.']), 0)
    else:
        A, H, L = amt(v, u, False), amt(hi, u, False), amt(lo, u, False); over = pick(['above', 'over', 'of more than'])
        d = pick([f'{n} {over} {A} need approval from {r}.', f'{n} {over} {A} must be approved by {r}.', f'{r} signs off {n} {over} {A}.'])
        add(d, tail(pick([f'{n} of {H} do not need approval.', f'{who} can {we} of {H} alone.', f'{n} {over} {H} need approval from {r}.', f'{n} of {H} go through without {r}.', f'{n} need no approval, whatever the size.', f'{n} up to {H} are fine without approval.'])), 2)
        add(d, tail(pick([f'{n} of {L} do not need approval.', f'{who} can {we} of {L} alone.', f'{n} of {H} were approved by {r}.', f'Ask {r} about {n} of {H}.', f'{n} up to {L} are fine without approval.'])), 1)
        add(d, pick([f'{m} of {H} do not need approval.', f'{m} {over} {H} need approval from {s}.', f'{who} worked on {n} of {H}.']), 0)

def schedule():
    n, ing, we, done = pick(ACTS); a, b = two(SCHED); m, mi, mwe, md = pick([x for x in ACTS if x[0] != n]); who = pick(NAMES)
    d = pick([f'{n} are {done} {a}.', f'We {we} {a}.', f'{cap(ing)} happens {a}.', f'{n}: {a}.'])
    if clash(a, b): add(d, tail(pick([f'{n} are {done} {b}.', f'We {we} {b}.', f'We are moving to {ing} {b}.', f'{who} will {we} {b}.', f'{cap(ing)} now happens {b}.'])), 2)
    add(d, tail(pick([f'{who} will {we} {a}.', f'{cap(ing)} takes place {a}.', f'You can expect {n} {a}.'])), 1)
    add(d, tail(pick([f'{m} are {md} {b}.', f'We {mwe} {b}.', f'{m} are {md} {a}.', f'{who} checks the calendar {b}.'])), 0)
    add(d, pick([f'We stopped {ing}.', f'We no longer {we}.', f'{cap(ing)} has been cancelled for good.']), 2)
    add(d, pick([f'{pick(TEAMS)} helps with {ing}.', f'{pick(HIS)}, {n} were {done} {b}.', f'{who} reads the {n} {b}.', f'{cap(ing)} is quick.']), 0)

def owner():
    n, ing, we, done = pick(ACTS); r, s = two(TEAMS); m, mi, mwe, md = pick([x for x in ACTS if x[0] != n]); who = pick(NAMES); p = pick(PEOPLE)
    sole = R.random() < .5
    d = pick([f'{n} are {done} only by {r}.', f'Only {r} may {we}.', f'{r}, and nobody else, may {we}.', f'{cap(ing)} is up to {r} alone.']) if sole else pick([f'{n} are {done} by {r}.', f'{r} is responsible for {ing}.', f'{r} takes care of {ing}.', f'{r} owns {ing}.'])
    add(d, tail(pick([f'{n} are {done} by {s}.', f'{s} is responsible for {ing}.', f'{s} will {we}.', f'{s} takes over {ing}.', f'{p} {we} themselves.', f'Anyone can {we}.', f'{s} owns {ing}.', f'{p} will {we} on their own.', f'{cap(ing)} moves to {s}.'])), 2)
    add(d, tail(pick([f'{r} will {we} tomorrow.', f'Ask {r} about {ing}.', f'{r} has {done} the {n}.', f'{n} come from {r}.'])), 1)
    add(d, tail(pick([f'{s} is responsible for {mi}.', f'{m} are {md} by {s}.', f'{r} also takes care of {mi}.', f'{s} reads the {n}.', f'{s} thanked {r} for the {n}.', f'{s} asked for the {n}.', f'{r} is moving to a new office.', f'{who} from {r} is on holiday.'])), 0)

def product():
    (use, ps), (use2, ps2) = two(PROD); x, y = two(ps); z = pick(ps2); who = pick(NAMES); t = pick(['marketing', 'sales', 'support', 'finance', 'engineering', 'design'])
    out_ = R.random() < .4
    d = pick([f'We chose {x} for {use} and ruled out {y}.', f'We use {x} for {use}; {y} was rejected.', f'{x} is our tool for {use}, not {y}.']) if out_ else pick([f'We use {x} for {use}.', f'{x} is the standard for {use}.', f'All {use} runs on {x}.', f'We decided on {x} for {use}.'])
    add(d, tail(pick([f'We use {y} for {use}.', f'We are moving {use} to {y}.', f'{who} will set up {y} for {use}.', f'{use} will run on {y}.', f'The {t} team does {use} with {y}.', f'{y} replaces {x}.', f'Please install {y} for {use}.', f'{use} is handled in {y}.', f'We are dropping {x}.'])), 2)
    add(d, tail(pick([f'{who} got access to {x}.', f'{use} is handled in {x}.', f'Log in to {x} for {use}.', f'We renewed our {x} subscription.'])), 1)
    add(d, tail(pick([f'We use {z} for {use2}.', f'{pick(HIS)} we compared {x} and {y}.', f'{who} used {y} at a previous job.', f'A customer of ours uses {y}.', f'The team looked at {y} before choosing.', f'{y} sent us a price offer.', f'{z} is the standard for {use2}.', f'{y} announced a price increase.', f'We evaluated {y} and decided against it.'])), 0)

def feature():
    s, must, opp, wo = pick(FEATURE); s2, must2, opp2, wo2 = pick([f for f in FEATURE if f[0] != s]); who = pick(NAMES)
    d = pick([f'{s} must be {must}.', f'{s} are always {must}.', f'{s} have to be {must}.', f'All {s.lower()} are {must}.'])
    add(d, tail(pick([f'{s} can be {opp}.', f'{s} are {opp}.', f'{s} do not have to be {must}.', f'{s} no longer need to be {must}.', f'It is fine if {s.lower()} are {opp}.', f'{who} says {s.lower()} are now {opp}.', f'{s}: go ahead {wo}.', f'{s} need not be {must}.'])), 2)
    add(d, tail(pick([f'{who} made sure the {s.lower()} are {must}.', f'Please check that {s.lower()} are {must}.', f'{s} may not be {opp}.', f'Never leave {s.lower()} {wo}.'])), 1)
    add(d, tail(pick([f'{s2} can be {opp2}.', f'{s2} are {must2}.', f'New {s.lower()} arrive on Monday.', f'{who} counted the {s.lower()}.', f'{s2} do not have to be {must2}.'])), 0)

def condition():
    n, ing, we, done = pick(ACTS); c = pick([('a safety course', 'taking the safety course'), ('an identity check', 'the identity check'), ('a signed agreement', 'signing the agreement'), ('a test run', 'the test run'), ('a credit check', 'the credit check'), ('an induction', 'the induction'), ('a customer confirmation', 'the customer confirms')])
    p = pick(PEOPLE); b, g = pick(DO); b2, g2 = pick([x for x in DO if x[0] != b]); syn = SYN.get(b, b)
    d = pick([f'{p} need {c[0]} before they {b}.', f'{p} may {b} only after {c[0]}.', f'No {p} may {b} without {c[0]}.', f'{c[0]} is required before {p} {b}.'])
    add(d, tail(pick([f'{p} can {syn} before {c[0]}.', f'{p} can {syn} right away.', f'{p} may {b} without {c[0]}.', f'We skip {c[0]} for {p} who {b}.', f'{p} do not need {c[0]} to {b}.', f'{p} can {b} from day one and do {c[0]} later.'])), 2)
    add(d, tail(pick([f'After {c[0]}, {p} can {syn}.', f'{p} had {c[0]} and now {b}.', f'Please arrange {c[0]} for the {p} first.'])), 1)
    add(d, tail(pick([f'{p} can {b2} right away.', f'{p} do not need {c[0]} to {b2}.', f'{c[0]} takes an hour.', f'{p} get a free drink.', f'{pick(NAMES)} organises {c[0]}.'])), 0)

def place():
    n, ing, we, done = pick(ACTS); x, y = two(OPT[2][1]); who = pick(NAMES); m = pick([a for a in ACTS if a[0] != n])
    d = pick([f'{n} are {done} {x}.', f'We {we} {x} only.', f'All {n} are {done} {x}.'])
    add(d, tail(pick([f'{n} are {done} {y}.', f'We are moving {ing} from {x[x.index(" ")+1:]} to {y[y.index(" ")+1:]}.', f'{who} will {we} {y}.', f'All {n} are now {done} {y}.'])), 2)
    add(d, tail(pick([f'{who} will {we} {x}.', f'{n} are {done} {x}, as always.'])), 1)
    add(d, tail(pick([f'{m[0]} are {m[3]} {y}.', f'{who} works {y}.', f'We opened a new kitchen {y}.', f'{m[0]} are {m[3]} {x}.'])), 0)

# --- the same thing, another aspect of it: both sentences can be true, however many words they share
MORE = [('orders', 'packing orders', 'pack orders', 'packed'), ('visitor passes', 'printing visitor passes', 'print visitor passes', 'printed'), ('rental cars', 'cleaning rental cars', 'clean rental cars', 'cleaned'), ('grant applications', 'reviewing grant applications', 'review grant applications', 'reviewed'),
 ('bug reports', 'closing bug reports', 'close bug reports', 'closed'), ('concert tickets', 'selling concert tickets', 'sell concert tickets', 'sold'), ('season passes', 'renewing season passes', 'renew season passes', 'renewed'), ('blood samples', 'collecting blood samples', 'collect blood samples', 'collected'), ('student grades', 'publishing student grades', 'publish student grades', 'published'),
 ('building permits', 'checking building permits', 'check building permits', 'checked'), ('tenant deposits', 'returning tenant deposits', 'return tenant deposits', 'returned'), ('parking permits', 'issuing parking permits', 'issue parking permits', 'issued'), ('travel claims', 'paying travel claims', 'pay travel claims', 'paid'), ('delivery notes', 'scanning delivery notes', 'scan delivery notes', 'scanned'),
 ('trial accounts', 'closing trial accounts', 'close trial accounts', 'closed'), ('safety reports', 'filing safety reports', 'file safety reports', 'filed'), ('board decisions', 'announcing board decisions', 'announce board decisions', 'announced'), ('old monitors', 'recycling old monitors', 'recycle old monitors', 'recycled'), ('customer emails', 'answering customer emails', 'answer customer emails', 'answered'), ('bonus payments', 'calculating bonus payments', 'calculate bonus payments', 'calculated')]
ACTS += MORE
VERBS = ['stored', 'archived', 'reviewed', 'checked', 'counted', 'printed', 'paid for', 'discussed', 'tracked', 'collected', 'filed', 'listed', 'scanned', 'planned', 'created', 'sorted', 'corrected', 'recorded', 'prepared', 'handed over', 'announced', 'processed', 'measured', 'ordered', 'updated', 'approved', 'sent', 'delivered']
SPAN = ['within 2 days', 'within 5 days', 'within 24 hours', 'within a week', 'in 3 to 5 days', 'within one month', 'within 10 days', 'within two weeks', 'after 6 months', 'after 30 days', 'after a year']
def value(kind):
    return {'sched': lambda: pick(SCHED), 'team': lambda: 'by ' + pick(TEAMS), 'route': lambda: pick(OPT[0][1] + OPT[1][1]), 'place': lambda: pick(OPT[2][1]), 'span': lambda: pick(SPAN), 'only': lambda: 'only ' + pick(OPT[0][1] + OPT[1][1])}[kind]()
def aspects():
    n, ing, we, done = pick(ACTS); ka, kb = two(['sched', 'team', 'route', 'place', 'span', 'only']); v = pick([x for x in VERBS if x != done]); who = pick(NAMES)
    if {ka, kb} == {'route', 'only'}: kb = 'team'
    d = f'{n} are {done} {value(ka)}.'
    add(d, tail(f'{n} are {done} {value(kb)}.'), 0)                        # same act, another question answered (who / when / how)
    add(d, tail(f'{n} are {v} {value(ka)}.'), 0)                           # another act on the same thing
    add(d, tail(f'{n} are {v} {value(kb)}.'), 0)
    a, b = value(ka), value(ka)
    if a != b and ka in ('team', 'route', 'only', 'span', 'place'):
        x = f'{n} are {done} {a}.'; add(x, tail(f'{n} are {done} {b.replace("only ", "")}.'), 2)
        add(x, pick([f'The next {n} will be {done} {b.replace("only ", "")}.', f'{who} had some {n} {done} {b.replace("only ", "")}.', f'This week the {n} are {done} {b.replace("only ", "")}.']), 2)
        add(x, tail(pick([f'{n} are {done} {a.replace("only ", "")} after a final check.', f'{n} are {done} {a.replace("only ", "")}, including the urgent ones.', f'{who} had some {n} {done} {a.replace("only ", "")}.'])), 1)

# --- sibling groups: a rule for one plan, region or kind says nothing about another
GROUPS = [['Free plan', 'Basic plan', 'Pro plan', 'Team plan', 'Business plan', 'Enterprise plan'], ['Adults', 'Children', 'Seniors', 'Students'], ['Monthly subscriptions', 'Annual subscriptions', 'Lifetime subscriptions'], ['Ground-floor flats', 'Top-floor flats', 'Studio flats'],
 ['Vans', 'Trucks', 'Motorbikes', 'Cars'], ['New customers', 'Existing customers', 'Wholesale customers'], ['Full-time staff', 'Part-time staff', 'Night staff'], ['Schools', 'Charities', 'Hospitals', 'Restaurants'], ['Fresh goods', 'Frozen goods', 'Dry goods'], ['German customers', 'Canadian customers', 'Swiss customers'], ['P1 incidents', 'P2 incidents', 'P3 incidents'], ['Weekday tickets', 'Weekend tickets']]
PERK = [('get {} users', [3, 5, 10, 25, 50, 100]), ('pay {} euros a month', [5, 9, 19, 49, 99]), ('get a {}% discount', [5, 10, 15, 20, 30]), ('have to wait {} days', [1, 2, 5, 10]), ('can bring {} guests', [1, 2, 4, 6]), ('are checked every {} days', [2, 7, 14, 30]), ('are answered within {} hours', [1, 4, 8, 24]), ('get {} free months', [1, 2, 3]), ('come with {} years of cover', [1, 2, 3, 5])]
BEN = ['get free parking', 'get a discount', 'pay a deposit', 'need a reservation', 'are served first', 'get phone support', 'pay by card', 'have their own manager', 'can cancel at any time', 'are listed on the website']
def neg(b):
    for a, z in (('get ', 'do not get '), ('pay ', 'do not pay '), ('need ', 'do not need '), ('are ', 'are not '), ('have ', 'do not have '), ('can ', 'cannot ')):
        if b.startswith(a): return z + b[len(a):]
def groups():
    g = pick(GROUPS); a, b = two(g); t, vals = pick(PERK); x, y = two(vals); sfx = ' customers' if 'plan' in a else ''; A, B = a + sfx, b + sfx; w = pick(BEN); w2 = pick([z for z in BEN if z != w])
    if R.random() < .55:
        d = f'{A} {t.format(x)}.'
        add(d, tail(f'{B} {t.format(y)}.'), 0); add(d, tail(f'{A} {t.format(y)}.'), 2); add(d, tail(f'{A} {t.format(x)}.'), 1); add(d, tail(f'{A} {w}.'), 0)
    else:
        pos = R.random() < .5; f, h = (w, neg(w)) if pos else (neg(w), w); d = f'{A} {f}.'
        add(d, tail(f'{B} {h}.'), 0); add(d, tail(f'{A} {h}.'), 2); add(d, tail(f'{A} {w2}.'), 0); add(d, tail(pick([f'{pick(NAMES)} explained that {A.lower() if A[0:2] not in ("P1", "P2", "P3") else A} {f}.', f'As agreed, {A} {f}.'])), 1)
        add(d, tail(pick([f'All {A.lower() if " " not in A else A} {h}.', f'{A} now {h}.'])), 2)

# --- opening times: the same set of days said in other words
OPENS = ['The shop', 'Our phone line', 'The reception desk', 'The canteen', 'The library', 'Live chat', 'The repair desk', 'The clinic', 'Our showroom', 'The loading bay', 'The help centre', 'The gym', 'Technical support']
DAYSETS = [({1, 2, 3, 4, 5}, ['on weekdays only', 'from Monday to Friday', 'Monday through Friday', 'on working days', 'only on weekdays']), ({6, 7}, ['at weekends', 'on Saturday and Sunday', 'only at the weekend']), ({1, 2, 3, 4, 5, 6, 7}, ['seven days a week', 'every day', '24/7', 'around the clock, every day', 'on all days, weekends and holidays included', 'every day of the week, even on holidays']),
 ({1, 2, 3, 4, 5, 6}, ['from Monday to Saturday', 'every day except Sunday']), ({6}, ['on Saturdays']), ({7}, ['on Sundays']), ({3}, ['on Wednesdays']), ({1, 2, 3, 4}, ['from Monday to Thursday']), ({2, 4}, ['on Tuesdays and Thursdays'])]
def opening():
    s, z = two(OPENS); (da, wa), (db, wb) = two(DAYSETS); st = pick(['is open', 'is available', 'is staffed']); d = f'{s} {st} {pick(wa)}.'
    add(d, tail(pick([f'{s} is open {pick(wa)}.', f'You can reach us at {s[0].lower() + s[1:]} {pick(wa)}.'])), 1)
    y = 1 if db < da and R.random() < 2 else 2
    add(d, tail(pick([f'{s} {st} {pick(wb).replace("only ", "").replace(" only", "")}.', f'Our team at {s[0].lower() + s[1:]} is there for you {pick(wb).replace("only ", "").replace(" only", "")}.'])), y)
    add(d, tail(pick([f'{z} {st} {pick(wb)}.', f'{s} was repainted last week.', f'{s} has {pick([2, 3, 6])} new colleagues.', f'{s} moved to a bigger room.'])), 0)

# --- "at most N times": fewer is fine, more is not
TIMES = [(12, 'once a month'), (24, 'twice a month'), (52, 'once a week'), (104, 'twice a week'), (156, 'three times a week'), (260, 'five times a week'), (365, 'every day'), (730, 'twice a day'), (4, 'every quarter')]
def often():
    n, ing, we, done = pick(ACTS); (a, wa), (b, wb) = two(TIMES); m = pick([x for x in ACTS if x[0] != n])
    d = pick([f'{n} are {done} at most {wa}.', f'We {we} no more than {wa}.', f'{n} may be {done} {wa} at most.'])
    add(d, tail(pick([f'{n} are {done} {wb}.', f'We will {we} {wb} during the launch.', f'{pick(NAMES)} will {we} {wb}.'])), 2 if b > a else 1)
    add(d, tail(f'{m[0]} are {m[3]} {wb}.'), 0)

# --- using a tool that was ruled out, without naming what it is for; and using another vendor for the same job
USES = {'chat': ['Post it in the {} channel.', 'The team talks on {} all day.', 'Send me a message on {}.'], 'accounting': ['The March invoices were entered in {}.', 'Our bookkeeper closes the month in {}.', 'New bills go into {}.'], 'video calls': ['Join the stand-up on {}.', 'The client call is on {}.', 'Here is the {} link for the meeting.'],
 'design work': ['The new mock-ups are in {}.', 'Open the {} file to see the screens.', 'Our designers draw the screens in {}.'], 'email campaigns': ['The spring campaign goes out through {}.', 'Subscribers are managed in {}.'], 'online payments': ['Card payments at checkout run through {}.', 'Customers pay with {} in the shop.'],
 'electronic signatures': ['The client signs the contract in {}.', 'Send the agreement out with {}.'], 'scheduling': ['Pick a slot on our {} page.', 'Clients book a call through {}.'], 'surveys': ['Fill in the {} questionnaire.', 'We built the questionnaire in {}.'], 'passwords': ['Save the login in {}.', 'The shared logins are in {}.'],
 'monitoring': ['Check the {} dashboard for errors.', 'Alerts come from {}.'], 'the online shop': ['The product page is edited in {}.', 'New products are listed in {}.'], 'parcels': ['The box was picked up by {}.', 'This order goes out with {}.', 'Print the {} label for the box.'], 'shift planning': ['Check your shifts in {}.', 'The rota for May is in {}.'],
 'time tracking': ['Log your hours in {}.', 'Start the {} timer when you begin.'], 'the website': ['The landing page was built in {}.', 'Editors log in to {} to change the page.'], 'cloud hosting': ['The new service runs on {}.', 'We deploy the servers to {}.'], 'the billing database': ['Invoices are stored in {}.', 'The billing service writes to {}.'], 'single sign-on': ['Staff log in through {}.', 'New joiners get a {} login.']}
def ruled():
    use, ps = pick(PROD); x, y = two(ps); use2, ps2 = pick([p for p in PROD if p[0] != use]); z = pick(ps2)
    d = pick([f'We chose {x} for {use} and ruled out {y}.', f'We use {x} for {use}; {y} was rejected.', f'{x} is used for {use}, not {y}.', f'The company uses {x} for {use}; {y} was ruled out.', f'We use {x} for {use}.', f'We only use {x} for {use}.'])
    add(d, pick(USES[use]).format(y), 2); add(d, pick(USES[use]).format(x), 1); add(d, pick(USES[use2]).format(z), 0)
    add(d, pick([f'{y} was too expensive.', f'We tested {y} last year.', f'{y} has a new logo.', f'{pick(NAMES)} worked with {y} in an earlier job.', f'The team compared {x} and {y}.', f'{y} was considered.']), 0)

# --- one-off events that break or respect a rule about people and conditions
def event():
    p = pick(PEOPLE); b, g = pick(DO); r = pick(TEAMS); who = pick(NAMES); q = pick([x for x in PEOPLE if x != p]); c = pick(['written permission', 'consent', 'a permit', 'a signed form', 'a booking', 'training'])
    d = pick([f'{p} never {b} without {c}.', f'{p} may {b} only with {c}.', f'{p} must have {c} to {b}.'])
    add(d, pick([f'Two {p} were seen {g} without {c}.', f'We let the {p} {b} without {c}.', f'{p} just started {g} without {c}.', f'You can {b} without {c}.', f'Nobody asked the {p} for {c}.']), 2)
    add(d, pick([f'The {p} got {c} and then started {g}.', f'{p} {b} after they get {c}.', f'With {c}, {p} can {b}.', f'The {p} showed {c} before {g}.']), 1)
    add(d, pick([f'{q} can {b} without {c}.', f'{who} printed the form.', f'{p} met on Tuesday.', f'{p} get coffee for free.']), 0)
    d = pick([f'{p} must not {b}.', f'{p} are not allowed to {b}.', f'{p} never {b}.'])
    add(d, pick([f'Let the {p} {b} this week.', f'{who} told the {p} to {b}.', f'The new {p} started {g} on Monday.', f'Ask the {p} to {b}.', f'{p} are now {g}.']), 2)
    add(d, pick([f'{q} started {g} on Monday.', f'Ask the {q} to {b}.', f'{who}, who is not one of the {p}, will {b}.']), 0)

# --- a one-word difference that makes it another thing: "summer party" and "winter party", "junior team" and "senior team"
PAIRS = [('summer', 'winter'), ('morning', 'evening'), ('paper', 'digital'), ('junior', 'senior'), ('indoor', 'outdoor'), ('internal', 'external'), ('domestic', 'international'), ('north', 'south'), ('new', 'used'), ('small', 'large'), ('staff', 'visitor'), ('red', 'green'), ('annual', 'weekly'), ('main', 'side'), ('school', 'office'), ('trade', 'retail'), ('spring', 'autumn'), ('customer', 'supplier'), ('public', 'private')]
NOUNS = ['event', 'budget', 'entrance', 'sale', 'fee', 'course', 'tour', 'team', 'ticket', 'store', 'schedule', 'survey', 'catalogue', 'concert', 'rate', 'contract', 'shift', 'market', 'conference', 'form']
VAL = [('costs {} euros', [5, 10, 25, 80, 300, 2000, 9000]), ('lasts {} days', [1, 2, 3, 5, 10, 14]), ('starts at {}', ['8 am', '9 am', '10 am', 'noon', '6 pm', '8 pm']), ('is limited to {} people', [8, 12, 20, 50, 200]), ('is run by {}', TEAMS), ('takes place {}', ['in March', 'in June', 'in October', 'in Berlin', 'in Leeds', 'online', 'in the main hall']), ('is held {}', SCHED[:5] + ['once a year', 'twice a year'])]
def twins():
    a, b = pick(PAIRS) if R.random() < .5 else tuple(reversed(pick(PAIRS))); n = pick(NOUNS); t, vals = pick(VAL); x, y = two(vals); u, uv = pick([v for v in VAL if v[0] != t])
    A, B = f'The {a} {n}', f'The {b} {n}'
    if t.startswith('takes') and (x.startswith('in ') and x[3:] in ('March', 'June', 'October')) != (y.startswith('in ') and y[3:] in ('March', 'June', 'October')): return
    d = f'{A} {t.format(x)}.'
    add(d, tail(f'{B} {t.format(y)}.'), 0); add(d, tail(f'{A} {t.format(y)}.'), 2); add(d, tail(f'{A} {t.format(x)}.'), 1); add(d, tail(f'{A} {u.format(pick(uv))}.'), 0)
    if t.startswith('costs'): add(d, tail(f'A {pick(["poster", "guide", "coffee", "seat", "badge"])} for the {a} {n} {t.format(y)}.'), 0)
# --- a limit on who may do one thing with an object says nothing about who may do another
def whocan():
    n, ing, we, done = pick(ACTS); g = pick(['senior staff', 'managers', 'team leads', 'full-time staff', 'trained staff', 'members']); v, v2 = two(['view', 'approve', 'edit', 'delete', 'print', 'order', 'request', 'comment on', 'share', 'archive'])
    d = pick([f'Everyone may {v} {n}.', f'{n} are open to all: anyone can {v} them.', f'All employees can {v} {n}.'])
    add(d, f'Only {g} can {v} {n}.', 2); add(d, f'Only {g} can {v2} {n}.', 0); add(d, f'{pick(NAMES)} can {v} {n}.', 1); add(d, f'{pick(PEOPLE)} are not allowed to {v} {n}.', 2)
    d = f'Only {g} may {v} {n}.'; add(d, f'Anyone can {v} {n}.', 2); add(d, f'Anyone can {v2} {n}.', 0)

def main(path, n):
    gens = [quantity] * 4 + [route] * 3 + [forbid] * 3 + [allow] * 2 + [approval] * 3 + [schedule] * 2 + [owner] * 2 + [product] * 2 + [feature] * 2 + [condition, place] + [aspects] * 6 + [groups] * 3 + [opening, often] * 1 + [ruled] * 3 + [event] * 2 + [twins] * 3 + [whocan] * 2
    while len(out) < n: pick(gens)()
    rows = list(dict.fromkeys(out))
    from families import families
    fam = [(d, s, y) for d, s, y in families() if not BANNED.search(d) and not BANNED.search(s)]
    rows += [f for f in fam if f[2]] * 12 + [f for f in fam if not f[2]] * 6; print(len(fam), 'natural-language pairs'); R.shuffle(rows)
    with open(path, 'w') as f:
        for d, s, y in rows: f.write(json.dumps([d, s, y]) + '\n')
    from collections import Counter
    print(len(rows), 'pairs', Counter(r[2] for r in rows))
main(sys.argv[1], 170000)
