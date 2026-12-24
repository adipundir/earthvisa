// What each destination's OFFICIAL portal actually asks, and what the traveller
// actually goes through, per visa product. Source of truth for:
//
//   - the form (scripts/filing/evisa-form.mjs adds these steps and fields),
//   - the corridor's document list (scripts/seed-corridors.mjs),
//   - the "how this visa works" steps the app shows (GET /api/corridors),
//   - the operator's filing checklist (ops application page).
//
// Every entry was read off the government portal, its instructions or the
// destination's embassy; the research, with sources and what could not be
// verified, is in src/data/visa-portals/<ISO3>.json. When a portal changes,
// change it there first, then here.
//
// Copy rules: short, plain, no em or en dashes. The app shows these in big type.
//
// Shape of one destination:
//   portal      { name, url }  the official site an operator files on
//   journey     [{ icon, title }]  4 to 7 steps, as the traveller lives them
//   carry       what to have at the border
//   trip        extra trip-scope fields (asked once per group)
//   about       extra traveller fields (home, work, ...)
//   checks      background questions the portal asks; collapsed into one
//               "do any of these apply" question so most people tap No once
//   documents   { default: [kinds], <productId>: [kinds] }; "?" prefix = optional
//   business    extra fields for business products (-biz-)
//   stayPrivate false when the portal refuses a private address
//   notices     [{ tone, text }] shown on the trip step
//   products    { <productId>: { journey?, documents?, notices?, about? } } overrides

/** Document kinds: label and help, as the traveller sees them. */
export const DOCUMENTS = {
  passport_bio_page: { label: "Passport photo page", help: "In colour, all four corners visible." },
  photograph: { label: "Your photo", help: "Recent, white background, face straight, no glasses." },
  hotel_booking: { label: "Hotel booking", help: "In your name, for your stay." },
  return_ticket: { label: "Return ticket", help: "Your flight back or onward." },
  bank_statement: { label: "Bank statement", help: "Last 3 months, in English." },
  cover_letter: { label: "Cover letter", help: "Signed. Why you are going, where, and for how long." },
  invitation_letter: { label: "Invitation letter", help: "From the company you are visiting, signed." },
  travel_insurance: { label: "Travel insurance", help: "Covers your whole stay." },
  work_contract: { label: "Work contract", help: "Or a letter showing the assignment." },
  company_registration: { label: "Host company registration", help: "From the company that invites you." },
  sponsor_letter: { label: "Sponsor letter", help: "From your host company, signed." },
  proof_of_residence: { label: "Proof of address", help: "Aadhaar, a utility bill or a bank letter." },
  yellow_fever_certificate: { label: "Yellow fever card", help: "India asks for it when you fly back." },
  held_visa: { label: "Your US, UK, Schengen, Canada, Australia or Japan visa", help: "The visa page. It must still be valid." },
  host_letter: { label: "Letter from your host in Indonesia", help: "From a company or institution, or your Indonesian spouse or parent." },
  cv: { label: "Your CV", help: "One or two pages." },
  itinerary: { label: "Travel plan", help: "Where you go, day by day." },
  employer_letter: { label: "Letter from your company", help: "On letterhead, signed. Why you are travelling." },
  eligibility_proof: { label: "Proof you qualify", help: "Company, ministry or family letter, or the immigration permission letter." },
};

// ─── Reusable fields ────────────────────────────────────────────────────────

const yesNo = [
  { value: "no", label: "No" },
  { value: "yes", label: "Yes" },
];

const OCCUPATIONS = [
  { value: "employee", label: "Employee" },
  { value: "self_employed", label: "Business owner or self employed" },
  { value: "student", label: "Student" },
  { value: "homemaker", label: "Homemaker" },
  { value: "retired", label: "Retired" },
  { value: "unemployed", label: "Not working" },
];

const F = {
  entryPort: (ports, label = "Where you land") => ({
    path: "travel.entry_port",
    label,
    widget: "choice",
    options: ports.map((p) => ({ value: p, label: p })),
  }),
  exitPort: (ports) => ({
    path: "travel.exit_port",
    label: "Where you leave from",
    widget: "choice",
    options: ports.map((p) => ({ value: p, label: p })),
  }),
  flight: { path: "travel.flight_number", label: "Flight number", widget: "text", placeholder: "6E 1631", help: "Not booked yet? Leave it, we will ask later.", optional: true },
  departureCity: { path: "travel.departure_city", label: "City you fly from", widget: "text", placeholder: "Mumbai" },
  homeAddress: { path: "home.address", label: "Home address", widget: "text" },
  homeCity: { path: "home.city", label: "City", widget: "text" },
  homeState: { path: "home.state", label: "State", widget: "text" },
  homePostcode: { path: "home.postcode", label: "PIN code", widget: "text", placeholder: "400001" },
  occupation: { path: "applicant.occupation", label: "What you do", widget: "choice", options: OCCUPATIONS },
  employer: {
    path: "applicant.employer",
    label: "Company or college",
    widget: "text",
    optional: true,
    visibleWhen: { path: "applicant.occupation", equals: "employee" },
  },
  marital: {
    path: "applicant.marital_status",
    label: "Marital status",
    widget: "choice",
    options: [
      { value: "single", label: "Single" },
      { value: "married", label: "Married" },
      { value: "divorced", label: "Divorced" },
      { value: "widowed", label: "Widowed" },
    ],
  },
  religion: {
    path: "applicant.religion",
    label: "Religion",
    widget: "choice",
    options: ["Hindu", "Muslim", "Christian", "Sikh", "Buddhist", "Jain", "None", "Other"].map((r) => ({
      value: r.toLowerCase(),
      label: r,
    })),
  },
  stayDays: { path: "travel.stay_days", label: "Days you will stay", widget: "integer" },
  funds: { path: "travel.funds_usd", label: "Money you will carry, in US dollars", widget: "integer", placeholder: "1000" },
  visitedBefore: (country) => ({
    path: "history.visited_before",
    label: `Been to ${country} in the last year?`,
    widget: "choice",
    options: yesNo,
  }),
};

const HOME = [F.homeAddress, F.homeCity, F.homeState, F.homePostcode];

const BUSINESS_HOST = [
  { path: "business.company_name", label: "Company you are visiting", widget: "text" },
  { path: "business.company_address", label: "Its address", widget: "text" },
  { path: "business.company_phone", label: "Its phone number", widget: "text" },
];

// Background questions, phrased the way the portals ask them.
const CHECK = {
  refused: "Refused a visa or entry by any country",
  deported: "Deported or removed from any country",
  convicted: "Convicted of a crime anywhere",
  overstayed: "Overstayed a visa anywhere",
  terror: "Involved in terrorism",
  hardship: "Expect trouble returning to India",
  proceedings: "Facing criminal charges now",
  mental: "Being treated for a mental illness",
  laws: "Broken a law in this country before",
};

// ─── Journey building blocks ────────────────────────────────────────────────

const J = {
  fill: { icon: "form", title: "Fill in your details here" },
  file: (portal) => ({ icon: "send", title: `We file it on ${portal}` }),
  review: (who, time) => ({ icon: "clock", title: `${who} reviews it, ${time}` }),
  arrives: (doc) => ({ icon: "mail", title: `${doc} arrives here and by email` }),
  print: (what = "Print it") => ({ icon: "print", title: what }),
  border: (text) => ({ icon: "plane", title: text }),
};

// ─── Destinations ───────────────────────────────────────────────────────────

export const VISA_SPECS = {
  VNM: {
    portal: { name: "Vietnam e-Visa portal", url: "https://evisa.gov.vn/" },
    journey: [
      J.fill,
      J.file("Vietnam's official portal"),
      J.review("Vietnam", "5 to 30 working days"),
      J.arrives("Your e-visa PDF"),
      J.print("Print it, keep your passport"),
      J.border("Show both at immigration"),
    ],
    carry: ["Printed e-visa", "The same passport"],
    trip: [
      F.entryPort(VNM_AIRPORTS()),
      F.exitPort(VNM_AIRPORTS()),
    ],
    about: [...HOME, F.occupation, F.employer, F.religion, F.visitedBefore("Vietnam")],
    checks: ["laws", "convicted"],
    documents: { default: ["passport_bio_page", "photograph"] },
    notices: [{ tone: "info", text: "Apply at least 2 weeks before you fly. Vietnam can take up to 30 working days." }],
  },

  KHM: {
    portal: { name: "Cambodia e-Visa", url: "https://www.evisa.gov.kh/" },
    journey: [
      J.fill,
      J.file("Cambodia's official portal"),
      J.review("Cambodia", "about 3 working days"),
      J.arrives("Your e-visa"),
      J.print(),
      J.border("Show it with your passport"),
    ],
    carry: ["Printed e-visa", "The same passport"],
    trip: [
      F.entryPort([
        "Techo International Airport (Phnom Penh)",
        "Siem Reap Angkor International Airport",
        "Sihanoukville International Airport",
      ]),
    ],
    about: [...HOME, F.occupation],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph"], "khm-biz-evisa-30d-single": ["passport_bio_page", "photograph", "invitation_letter"] },
  },

  LAO: {
    portal: { name: "Lao eVisa", url: "https://laoevisa.gov.la/" },
    journey: [
      J.fill,
      J.file("the Laos portal"),
      J.review("Laos", "about 3 working days"),
      J.arrives("Your approval letter"),
      J.print("Print it, phone screens are refused"),
      J.border("Use an eVisa port, show letter and passport"),
    ],
    carry: ["Printed approval letter", "Hotel booking", "Return ticket", "Proof of money for the trip"],
    trip: [
      F.entryPort([
        "Wattay International Airport (Vientiane)",
        "Luang Prabang International Airport",
        "Pakse International Airport",
        "Friendship Bridge I (Vientiane)",
        "Friendship Bridge II (Savannakhet)",
        "Friendship Bridge IV (Bokeo)",
        "Boten checkpoint",
        "Boten Railway Station",
        "Khamsavath Railway Station (Vientiane)",
      ]),
      { path: "travel.vehicle", label: "How you arrive", widget: "choice", options: [
        { value: "plane", label: "Plane" }, { value: "train", label: "Train" }, { value: "road", label: "Car or bus" },
      ] },
    ],
    about: [...HOME, F.occupation],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph", "?hotel_booking", "?return_ticket"] },
    notices: [{ tone: "info", text: "Laos may ask for your hotel, ticket or bank statement. Reply within 30 days or the fee is lost." }],
  },

  MMR: {
    portal: { name: "Myanmar eVisa", url: "https://evisa.moip.gov.mm/" },
    journey: [
      J.fill,
      J.file("Myanmar's official portal"),
      J.review("Myanmar", "3 or more working days"),
      J.arrives("Your approval letter"),
      J.print(),
      J.border("Visa is stamped when you land"),
    ],
    carry: ["Printed approval letter", "Hotel booking", "Return ticket"],
    stayPrivate: false,
    trip: [
      F.entryPort([
        "Yangon International Airport",
        "Mandalay International Airport",
        "Nay Pyi Taw International Airport",
        "Kawthaung land border",
      ]),
    ],
    about: [...HOME, F.occupation],
    checks: [],
    documents: {
      default: ["passport_bio_page", "photograph", "hotel_booking", "return_ticket"],
      "mmr-biz-evisa-70d-single": ["passport_bio_page", "photograph", "invitation_letter", "sponsor_letter", "company_registration"],
    },
    business: [...BUSINESS_HOST, { path: "business.company_registration_number", label: "Its registration number", widget: "text" }],
    notices: [{ tone: "info", text: "Myanmar needs a hotel. Staying with friends is not accepted." }],
  },

  IDN: {
    portal: { name: "Indonesia e-Visa", url: "https://evisa.imigrasi.go.id/" },
    journey: [
      J.fill,
      J.file("Indonesia's official portal"),
      J.review("Indonesia", "about 5 working days"),
      J.arrives("Your e-visa PDF"),
      { icon: "form", title: "Fill the free arrival card, 3 days before" },
      J.border("Show visa and return ticket"),
    ],
    carry: ["Your e-visa", "Return ticket", "All Indonesia arrival card"],
    trip: [],
    about: [...HOME, F.occupation],
    checks: [],
    documents: {
      default: ["passport_bio_page", "photograph", "bank_statement"],
      "idn-evoa-30d-single": ["passport_bio_page", "photograph", "?return_ticket"],
      "idn-biz-evisa-60d-single": ["passport_bio_page", "photograph", "bank_statement", "invitation_letter"],
      "idn-evisa-60d-multiple": ["passport_bio_page", "photograph", "bank_statement", "host_letter", "cv", "itinerary"],
      "idn-biz-evisa-60d-multiple": ["passport_bio_page", "photograph", "bank_statement", "invitation_letter", "cv", "itinerary"],
    },
    products: {
      "idn-evoa-30d-single": {
        journey: [
          J.fill,
          J.file("Indonesia's official portal"),
          { icon: "clock", title: "Usually approved quickly" },
          J.arrives("Your e-VOA"),
          { icon: "form", title: "Fill the free arrival card, 3 days before" },
          J.border("Walk through with visa and return ticket"),
        ],
      },
      "idn-evisa-60d-multiple": {
        notices: [
          { tone: "info", text: "Valid 1 year. Stay up to 60 days each visit." },
          { tone: "warn", text: "You need a letter from a host in Indonesia: a company, an institution, or your Indonesian spouse or parent." },
        ],
      },
      "idn-biz-evisa-60d-multiple": {
        notices: [{ tone: "info", text: "Valid 1 year. Stay up to 60 days each visit." }],
      },
    },
    notices: [{ tone: "info", text: "Your bank statement should show at least USD 2,000." }],
  },

  LKA: {
    portal: { name: "Sri Lanka ETA", url: "https://www.eta.gov.lk/slvisa/" },
    journey: [
      J.fill,
      J.file("Sri Lanka's ETA site"),
      J.review("Sri Lanka", "usually within 48 hours"),
      J.arrives("Your ETA approval"),
      J.border("Show passport and return ticket on arrival"),
    ],
    carry: ["ETA approval", "Return ticket"],
    trip: [F.departureCity, F.flight],
    about: [...HOME, F.occupation],
    checks: [],
    documents: { default: ["passport_bio_page"], "lka-biz-eta-30d-multiple": ["passport_bio_page", "invitation_letter", "return_ticket"] },
    business: BUSINESS_HOST,
    products: {
      "lka-biz-eta-30d-multiple": {
        notices: [{ tone: "warn", text: "Your Sri Lankan host must hand in their papers at the immigration office in Colombo." }],
      },
    },
  },

  HKG: {
    portal: { name: "Hong Kong Pre-arrival Registration", url: "https://www.gov.hk/en/apps/immdes2indianparreg.htm" },
    journey: [
      J.fill,
      J.file("Hong Kong's official site"),
      { icon: "clock", title: "Result in minutes, no government fee" },
      J.arrives("Your registration slip"),
      J.print("Print it on A4 and sign it"),
      J.border("Valid 6 months, 14 days a visit"),
    ],
    carry: ["Signed printed slip", "The same passport"],
    trip: [],
    about: [F.marital, F.homeCity, F.occupation, F.employer, F.funds],
    checks: ["refused", "deported", "convicted", "terror", "hardship"],
    documents: { default: ["passport_bio_page"] },
  },

  OMN: {
    portal: { name: "Royal Oman Police eVisa", url: "https://evisa.rop.gov.om/" },
    journey: [
      { icon: "shield", title: "You need a US, UK, Schengen, Canada, Australia or Japan visa" },
      J.fill,
      J.file("the Royal Oman Police portal"),
      J.review("Oman", "a few days"),
      J.arrives("Your e-visa"),
      J.border("Carry it with hotel and return ticket"),
    ],
    carry: ["e-visa", "Hotel booking", "Return ticket"],
    trip: [],
    about: [...HOME, F.occupation, {
      path: "eligibility.held_visa",
      label: "Which visa do you hold?",
      widget: "choice",
      help: "Oman gives Indians this e-visa only with one of these, still valid.",
      options: [
        { value: "us", label: "USA" }, { value: "uk", label: "UK" }, { value: "schengen", label: "Schengen" },
        { value: "canada", label: "Canada" }, { value: "australia", label: "Australia" }, { value: "japan", label: "Japan" },
      ],
    }],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph", "held_visa", "hotel_booking", "return_ticket", "travel_insurance"] },
    products: {
      "omn-evisa-30d-multiple": {
        notices: [{ tone: "info", text: "Valid 1 year. Stay up to 30 days each visit." }],
      },
    },
  },

  BHR: {
    portal: { name: "Bahrain eVisa", url: "https://www.evisa.gov.bh/" },
    journey: [
      J.fill,
      J.file("Bahrain's eVisa portal"),
      J.review("Bahrain", "3 to 5 working days"),
      { icon: "card", title: "We pay the visa fee once approved" },
      J.arrives("Your e-visa"),
      J.border("Print it and carry it"),
    ],
    carry: ["Printed e-visa", "Hotel booking", "Return ticket"],
    trip: [],
    about: [...HOME, F.occupation, F.employer],
    checks: [],
    documents: { default: ["passport_bio_page", "hotel_booking", "return_ticket", "bank_statement"] },
    notices: [{ tone: "info", text: "Your bank statement should show a regular income, about Rs 66,000 a month or more." }],
  },

  GEO: {
    portal: { name: "Georgia e-Visa", url: "https://www.evisa.gov.ge/GeoVisa/en/VisaApp" },
    journey: [
      J.fill,
      J.file("Georgia's official portal"),
      { icon: "shield", title: "You do a quick ID check, DuVerify" },
      J.review("Georgia", "about 5 working days"),
      J.arrives("Your e-visa PDF"),
      J.border("Carry it with insurance, hotel and ticket"),
    ],
    carry: ["Printed e-visa", "Travel insurance, GEL 30,000 cover", "Hotel booking", "Return ticket", "About USD 50 a day"],
    trip: [],
    about: [],
    checks: [],
    documents: {
      default: ["passport_bio_page", "photograph", "travel_insurance"],
      "geo-biz-evisa-90d-multiple": ["passport_bio_page", "photograph", "travel_insurance", "invitation_letter", "company_registration"],
    },
    notices: [{ tone: "warn", text: "Georgia requires travel insurance for your whole stay. It is checked at the border." }],
  },

  ETH: {
    portal: { name: "Ethiopia e-Visa", url: "https://www.evisa.gov.et/" },
    journey: [
      J.fill,
      J.file("Ethiopia's official portal"),
      J.review("Ethiopia", "up to 3 days"),
      J.arrives("Your approval letter"),
      J.print(),
      J.border("Show it at Addis Ababa airport"),
    ],
    carry: ["Printed approval letter", "Yellow fever card, India checks it when you return"],
    trip: [F.departureCity],
    about: [...HOME, F.occupation],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph", "?yellow_fever_certificate"] },
  },

  TZA: {
    portal: { name: "Tanzania e-Visa", url: "https://visa.immigration.go.tz/" },
    journey: [
      J.fill,
      J.file("Tanzania's official portal"),
      J.review("Tanzania", "up to 10 days"),
      J.arrives("Your visa grant notice"),
      J.print("Print it with your return ticket"),
      J.border("Show both at immigration"),
    ],
    carry: ["Printed grant notice", "Return ticket"],
    trip: [
      { path: "travel.first_stop", label: "Where you go first", widget: "choice", options: [
        { value: "mainland", label: "Tanzania mainland" }, { value: "zanzibar", label: "Zanzibar" },
      ] },
    ],
    about: [...HOME, F.occupation],
    checks: [],
    documents: {
      default: ["passport_bio_page", "photograph", "return_ticket"],
      "tza-biz-evisa-90d-single": ["passport_bio_page", "photograph", "return_ticket", "work_contract"],
      "tza-evisa-90d-multiple": ["passport_bio_page", "photograph", "return_ticket", "eligibility_proof"],
    },
    notices: [{ tone: "info", text: "Apply at least 10 days before you fly." }],
    products: {
      "tza-evisa-90d-multiple": {
        notices: [
          { tone: "info", text: "Valid 1 year. Stay up to 90 days each visit." },
          { tone: "warn", text: "Only for company directors, government work, visiting a spouse or child, or with immigration permission. For a holiday, pick single entry." },
        ],
        about: [{
          path: "eligibility.multiple_entry_reason",
          label: "Why you qualify",
          widget: "choice",
          options: [
            { value: "company_director", label: "Director of a Tanzanian company" },
            { value: "government", label: "Government project or official meeting" },
            { value: "family", label: "Visiting my spouse or child there" },
            { value: "permission", label: "I have a permission letter from immigration" },
          ],
        }],
      },
    },
  },

  UGA: {
    portal: { name: "Uganda e-Visa", url: "https://visas.immigration.go.ug/" },
    journey: [
      J.fill,
      J.file("Uganda's official portal"),
      J.review("Uganda", "usually a few days"),
      J.arrives("Your approval letter"),
      J.print(),
      J.border("Visa and fingerprints done at Entebbe"),
    ],
    carry: ["Printed approval letter", "Return ticket", "Hotel booking", "Yellow fever card, India checks it when you return"],
    trip: [],
    about: [...HOME, F.occupation, F.marital],
    checks: ["refused", "deported", "convicted", "proceedings", "mental"],
    documents: {
      default: ["passport_bio_page", "photograph", "return_ticket", "hotel_booking"],
      "uga-biz-evisa-90d-single": ["passport_bio_page", "photograph", "return_ticket", "invitation_letter", "cover_letter"],
    },
    notices: [{ tone: "info", text: "Uganda takes files up to 250 KB. We shrink yours for you." }],
  },

  ZMB: {
    portal: { name: "Zambia Immigration e-Services", url: "https://eservices.zambiaimmigration.gov.zm/" },
    journey: [
      J.fill,
      J.file("Zambia's official portal"),
      J.review("Zambia Immigration", "usually a few days"),
      J.arrives("Your approval letter"),
      J.print("Print it with the payment receipt"),
      J.border("Show both at immigration"),
    ],
    carry: ["Printed approval letter", "Payment receipt", "Hotel booking", "Return ticket"],
    trip: [{ path: "travel.next_destination", label: "Where you go after Zambia", widget: "text", placeholder: "Back to India" }],
    about: [...HOME, F.occupation],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph", "cover_letter", "hotel_booking", "return_ticket"] },
  },

  ZWE: {
    portal: { name: "Zimbabwe eVisa", url: "https://www.evisa.gov.zw/" },
    journey: [
      J.fill,
      J.file("Zimbabwe's official portal"),
      J.review("Zimbabwe", "about 7 working days"),
      J.arrives("Your e-visa with QR code"),
      J.print(),
      J.border("Show it at immigration"),
    ],
    carry: ["Printed e-visa", "Return ticket"],
    trip: [
      F.entryPort([
        "Harare airport",
        "Victoria Falls airport",
        "Bulawayo airport",
        "Victoria Falls border",
        "Kazungula border",
        "Beitbridge border",
        "Chirundu border",
      ]),
    ],
    about: [...HOME, F.occupation, F.marital, F.funds],
    checks: ["convicted"],
    documents: {
      default: ["passport_bio_page", "photograph", "proof_of_residence", "hotel_booking"],
      "zwe-biz-evisa-30d-single": ["passport_bio_page", "photograph", "proof_of_residence", "invitation_letter", "employer_letter"],
      "zwe-evoa-30d-single": ["passport_bio_page"],
    },
    products: {
      "zwe-evisa-45d-multiple": {
        notices: [{ tone: "info", text: "Valid 6 months. Come and go as often as you like." }],
      },
      "zwe-biz-evisa-30d-single": {
        notices: [{ tone: "info", text: "Valid 6 months. Come and go as often as you like." }],
      },
      "zwe-evoa-30d-single": {
        journey: [
          J.fill,
          { icon: "send", title: "We file your arrival form online" },
          J.arrives("Your reference number"),
          { icon: "card", title: "Pay USD 30 at the border" },
          J.border("The officer stamps your visa"),
        ],
        notices: [{ tone: "info", text: "The USD 30 visa fee is paid at the border, in cash. You pay us only for filing." }],
      },
    },
  },

  MDG: {
    portal: { name: "Madagascar eVisa", url: "https://evisamada-mg.com/" },
    journey: [
      J.fill,
      J.file("Madagascar's official portal"),
      J.review("Madagascar", "within 72 hours"),
      J.arrives("Your travel authorisation"),
      J.border("Show it at the eVisa counter"),
    ],
    carry: ["Travel authorisation, printed or on your phone", "Return ticket"],
    trip: [
      F.entryPort([
        "Ivato International Airport (Antananarivo)",
        "Fascene Airport (Nosy Be)",
        "Toamasina",
        "Mahajanga",
        "Antsiranana",
        "Toliara",
        "Sainte Marie",
        "Tolagnaro",
      ]),
    ],
    about: [],
    checks: [],
    documents: { default: ["passport_bio_page"] },
    notices: [{ tone: "info", text: "Your arrival date must be at least 7 days away." }],
  },

  UZB: {
    portal: { name: "Uzbekistan e-Visa", url: "https://e-visa.gov.uz/" },
    journey: [
      J.fill,
      J.file("Uzbekistan's official portal"),
      J.review("Uzbekistan", "about 3 working days"),
      J.arrives("Your e-visa PDF"),
      J.border("Carry it with the same passport"),
    ],
    carry: ["e-visa", "The same passport"],
    trip: [],
    about: [...HOME, F.occupation, F.employer],
    checks: [],
    documents: { default: ["passport_bio_page", "photograph"] },
  },

  TJK: {
    portal: { name: "Tajikistan e-Visa", url: "https://www.evisa.tj/" },
    journey: [
      J.fill,
      J.file("Tajikistan's official portal"),
      J.review("Tajikistan", "usually within days"),
      J.arrives("Your e-visa"),
      J.border("Carry it, printed or on your phone"),
    ],
    carry: ["e-visa", "The same passport"],
    trip: [
      { path: "travel.gbao_permit", label: "Going to the Pamirs (GBAO)?", widget: "choice", options: yesNo,
        help: "The permit costs USD 20 more. We will confirm before filing." },
    ],
    about: [...HOME, F.marital],
    checks: [],
    documents: { default: ["passport_bio_page"] },
    notices: [{ tone: "warn", text: "Your passport should be valid for 9 months or more." }],
  },

  KEN: {
    portal: { name: "Kenya eTA", url: "https://etakenya.go.ke/" },
    journey: [
      J.fill,
      J.file("Kenya's official eTA portal"),
      J.review("Kenya", "about 3 working days"),
      J.arrives("Your eTA PDF"),
      { icon: "shield", title: "Get a yellow fever shot 10 days before" },
      J.border("Show your eTA at check in and on arrival"),
    ],
    carry: ["eTA", "Return ticket", "Hotel booking", "Yellow fever card, India checks it when you return"],
    trip: [F.departureCity, F.flight],
    about: [...HOME, F.occupation, F.marital, F.visitedBefore("Kenya")],
    checks: ["convicted", "refused"],
    documents: { default: ["passport_bio_page", "photograph", "hotel_booking", "return_ticket", "?yellow_fever_certificate"] },
    notices: [{ tone: "info", text: "Kenya matches your photo to your passport. Use a clear, recent one." }],
  },
};

function VNM_AIRPORTS() {
  return [
    "Noi Bai Airport (Hanoi)",
    "Tan Son Nhat Airport (Ho Chi Minh City)",
    "Da Nang Airport",
    "Cam Ranh Airport (Nha Trang)",
    "Phu Quoc Airport",
    "Cat Bi Airport (Hai Phong)",
    "Phu Bai Airport (Hue)",
    "Can Tho Airport",
    "Van Don Airport",
  ];
}

// ─── Resolution ─────────────────────────────────────────────────────────────

const DEFAULT_JOURNEY = [
  J.fill,
  { icon: "send", title: "We file it on the official portal" },
  { icon: "clock", title: "The government reviews it" },
  J.arrives("Your visa"),
  J.border("Show it with your passport"),
];

/**
 * Everything known about one product. Null fields mean "use the generic form".
 * @param {string} iso3 destination
 * @param {string} productId visa_product_id
 */
export function visaSpec(iso3, productId) {
  const d = VISA_SPECS[iso3];
  if (!d) return null;
  const p = d.products?.[productId] ?? {};
  const business = /-biz-/.test(productId);
  const docKinds = p.documents ?? d.documents?.[productId] ?? d.documents?.default ?? null;
  return {
    portal: d.portal,
    journey: p.journey ?? d.journey ?? DEFAULT_JOURNEY,
    carry: d.carry ?? [],
    trip: d.trip ?? [],
    about: [...(d.about ?? []), ...(business ? d.business ?? [] : []), ...(p.about ?? [])],
    checks: (d.checks ?? []).map((k) => CHECK[k]),
    stayPrivate: d.stayPrivate !== false,
    notices: [...(d.notices ?? []), ...(p.notices ?? [])],
    documents: docKinds?.map((k) => {
      const optional = k.startsWith("?");
      const kind = optional ? k.slice(1) : k;
      const info = DOCUMENTS[kind] ?? { label: kind.replace(/_/g, " "), help: null };
      return { kind, label: info.label, required: !optional, help: info.help };
    }) ?? null,
  };
}

/** The steps the app shows on the destination page, for GET /api/corridors. */
export function journeyFor(iso3, productId) {
  const s = visaSpec(iso3, productId);
  return {
    steps: (s?.journey ?? DEFAULT_JOURNEY).map(({ icon, title }) => ({ icon, title })),
    carry: s?.carry ?? [],
    portal: s?.portal ?? null,
  };
}
