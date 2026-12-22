// Templates for the Phase 3 step 2 synthetic TRAINING generator, written independently of the
// evaluation corpus. Every template, frame and address structure belongs to exactly one split.
//
// Slots in templates and frames ({NAME}):
//   labelled:   PERSON (full name), PERSON_FIRST (given name only, still PERSON), ADDRESS, DOB, PASSWORD
//   unlabelled: TITLE, ORG, PLACE, STREETNAME, PRODUCT, ROOM, SKU, REF, VERSION, DATE, MONEY, QUARTER
// Frames wrap a body with {body}; frames contain no labelled slots, so negatives stay negative.
// Address structures use lower-case fields ({num}, {base}, …) resolved in generate.mjs.

export const TEMPLATES = {
  train: {
    PERSON: [
      "Could you loop in {PERSON} before Friday?",
      "{PERSON} signed for the parcel at reception.",
      "Meeting moved, {PERSON} can only do 3pm.",
      "The referee for this application is {PERSON}.",
      "Emergency contact: {PERSON} (sister)",
      "I spoke with {PERSON} from accounts this morning.",
      "Thanks {PERSON_FIRST}, that works for me.",
      "Ask {PERSON_FIRST} whether the van is free on Sunday.",
      "Tenant: {PERSON}",
      "Prescribing doctor: {TITLE}{PERSON}",
      "cc {PERSON} and {PERSON} on the final draft",
      "Witnessed by {PERSON} on behalf of the landlord.",
      "{PERSON} has requested a copy of the report.",
      "hey it's {PERSON_FIRST}, can you ring me back",
    ],
    ADDRESS: [
      "Please send the replacement to {ADDRESS}.",
      "We've moved! New place: {ADDRESS}",
      "Delivery details\n{ADDRESS}",
      "Registered office: {ADDRESS}",
      "I'm staying at {ADDRESS}, the house with the blue gate.",
      "Return label: {ADDRESS}",
      "The viewing is at {ADDRESS} on Saturday.",
      "Correspondence to {ADDRESS} only, please.",
      "Pick-up point: {ADDRESS}",
      "Forwarding details on file:\n{ADDRESS}",
      "Can the courier leave it at {ADDRESS}?",
      "Property: {ADDRESS}",
    ],
    DOB: [
      "I was born on {DOB}.",
      "D.O.B {DOB}",
      "Date of birth, {DOB}",
      "my birthday is {DOB}, so the birthday voucher applies",
      "Child's date of birth: {DOB}",
      "Birth date {DOB}",
      "She was born {DOB} in a small coastal town.",
    ],
    PASSWORD: [
      "Temporary login password: {PASSWORD}",
      "the guest wifi key is {PASSWORD}",
      "passcode {PASSWORD}, change it after first login",
      "Use {PASSWORD} as the password for the shared drive.",
      "admin / {PASSWORD}",
      "pw: {PASSWORD}",
      "I reset it to {PASSWORD} so we can both log in",
    ],
    MULTI: [
      "Name: {PERSON}\nPostal: {ADDRESS}\nDate of birth: {DOB}",
      "{PERSON} ({DOB}) lives at {ADDRESS}.",
      "Hi, this is {PERSON}. Please post the card to {ADDRESS}; the portal password is {PASSWORD}.",
      "Full name | {PERSON}\nDOB | {DOB}\nResidence | {ADDRESS}",
      "Account owner {PERSON}, login password {PASSWORD}.",
      "{PERSON_FIRST} asked me to forward this: new flat is {ADDRESS}.",
    ],
    NEGATIVE: [
      "Order {SKU} shipped via {ORG}.",
      "{ORG} reported revenue of {MONEY} in {QUARTER}.",
      "Your invoice dated {DATE} is attached.",
      "Forgot your password? Use the reset link sent to your inbox.",
      "The password must be at least 12 characters and include a symbol.",
      "Flights to {PLACE} are delayed this weekend.",
      "{STREETNAME} is closed for resurfacing until {DATE}.",
      "Version {VERSION} fixes the login timeout.",
      "Build {SKU} passed on {DATE}.",
      "Meeting room {ROOM} is booked from 2 to 4.",
      "The {PRODUCT} ships with a passcode-free setup.",
      "Customer reference {REF} created on {DATE}.",
      "We visited {PLACE} last spring and loved it.",
      "Thanks to everyone at {ORG} for the quick turnaround.",
    ],
  },
  dev: {
    PERSON: [
      "Our new hire {PERSON} starts on the 4th.",
      "Parcel addressed to {PERSON} was returned.",
      "Driver assigned: {PERSON}",
      "Lovely to meet you, {PERSON_FIRST}!",
      "The account holder, {PERSON}, has not replied.",
    ],
    ADDRESS: [
      "Invoice to be posted to {ADDRESS}.",
      "Our clinic is located at {ADDRESS}.",
      "Shipping to:\n{ADDRESS}",
      "Collect the documents from {ADDRESS} after 5.",
    ],
    DOB: [
      "Applicant DOB {DOB}",
      "born {DOB}, according to the passport copy",
      "the patient's birthday: {DOB}",
    ],
    PASSWORD: [
      "Network: Lantern-5G, key {PASSWORD}",
      "password set to {PASSWORD} for now",
      "the safe code phrase is {PASSWORD}",
    ],
    MULTI: [
      "Patient: {PERSON}; born {DOB}; home: {ADDRESS}",
      "Send {PERSON}'s parcel to {ADDRESS}.",
      "{PERSON} | pw {PASSWORD} | dob {DOB}",
    ],
    NEGATIVE: [
      "Ticket {REF} was escalated to {ORG}.",
      "Appointment confirmed for {DATE} at 10:30.",
      "Weather in {PLACE}: light rain.",
      "Set a new password from the account settings page.",
      "{STREETNAME} market reopens on {DATE}.",
    ],
  },
  gval: {
    PERSON: [
      "Please route the complaint to {PERSON} in billing.",
      "Next of kin: {PERSON}",
      "{PERSON_FIRST} said the keys are under the mat.",
      "Booked under the name {PERSON}.",
      "Statement prepared by {TITLE}{PERSON}, case officer.",
    ],
    ADDRESS: [
      "New residential details: {ADDRESS}",
      "Venue, {ADDRESS}",
      "Please update my postal details to {ADDRESS}.",
      "Mail the cheque to\n{ADDRESS}",
    ],
    DOB: [
      "My son was born on {DOB}.",
      "DOB {DOB} / age verified",
      "birth registered {DOB}",
    ],
    PASSWORD: [
      "login is rhea.ops and the pass is {PASSWORD}",
      "Router password -> {PASSWORD}",
      "secret word for the locker: {PASSWORD}",
    ],
    MULTI: [
      "Guardian {PERSON}\nResidence {ADDRESS}\nChild DOB {DOB}",
      "{PERSON}, wifi {PASSWORD}, flat at {ADDRESS}",
      "Records for {TITLE}{PERSON}: born {DOB}.",
    ],
    NEGATIVE: [
      "Shipment {SKU} left the {PLACE} depot on {DATE}.",
      "{ORG} opens a new office next spring.",
      "Policy renewal due {DATE}.",
      "Password changes take effect after you sign out.",
      "Release {VERSION} is scheduled for {DATE}.",
    ],
  },
};

export const FRAMES = {
  train: [
    "{body}",
    "Hi there,\n\n{body}\n\nCheers",
    "[chat] {body}",
    "SMS: {body}",
    "note: {body}",
    "{\"message\": \"{body}\"}",
    "<p>{body}</p>",
    "Comment by user: {body}",
    "2026-04-11T08:15:02Z support-bot: {body}",
  ],
  dev: [
    "Hello,\n{body}\nThanks in advance",
    "{body} (sent from mobile)",
    "<div class=\"msg\">{body}</div>",
  ],
  gval: [
    "Re: your request\n\n{body}\n\nKind regards",
    "| {body} |",
    "Voicemail transcript: {body}",
  ],
};

// Address structures. country selects the city pool; multiline/partial describe the structure.
export const ADDRESS_STRUCTURES = {
  train: [
    { id: "US_comma", country: "US", fmt: "{num} {base} {stype}, {city}, {st} {zip}" },
    { id: "US_apt", country: "US", fmt: "{num} {base} {stype}, Apt {unit}, {city}, {st} {zip}" },
    { id: "US_multiline", country: "US", multiline: true, fmt: "{num} {base} {stype}\n{city}, {st} {zip}" },
    { id: "UK_comma", country: "UK", fmt: "{num} {base} {stype}, {city} {ukpc}" },
    { id: "UK_multiline", country: "UK", multiline: true, fmt: "{num} {base} {stype}\n{city}\n{ukpc}" },
    { id: "IN_flat", country: "IN", fmt: "Flat {unit}, {building}, {base} {stype}, {city} - {pin}" },
    { id: "IN_locality", country: "IN", fmt: "{num}, {locality}, {city}, {st} {pin}" },
    { id: "AU_unit", country: "AU", fmt: "{unit}/{num} {base} {stype}, {city} {st} {aupc}" },
    { id: "DE_comma", country: "DE", fmt: "{destreet} {num}, {plz} {city}" },
    { id: "SG_blk", country: "SG", fmt: "Blk {sgblk} {sgarea} Street {sgst}, #{sgfl}-{unit}, Singapore {sgpc}" },
    { id: "IE_comma", country: "IE", fmt: "{num} {base} {stype}, {city}, Co. {st}, {eircode}" },
    { id: "PARTIAL_street", country: "US", partial: true, fmt: "{num} {base} {stype}" },
  ],
  dev: [
    { id: "CA_comma", country: "CA", fmt: "{num} {base} {stype}, {city}, {st} {capc}" },
    { id: "IN_multiline", country: "IN", multiline: true, fmt: "{num}, {base} {stype}\n{locality}\n{city} {pin}" },
    { id: "US_pobox", country: "US", fmt: "PO Box {pobox}, {city}, {st} {zip}" },
    { id: "PARTIAL_street_city", country: "UK", partial: true, fmt: "{num} {base} {stype}, {city}" },
  ],
  gval: [
    { id: "UK_flat_house", country: "UK", fmt: "Flat {unit}, {building}, {num} {base} {stype}, {city} {ukpc}" },
    { id: "AU_multiline", country: "AU", multiline: true, fmt: "{num} {base} {stype}\n{city} {st} {aupc}" },
    { id: "IE_multiline", country: "IE", multiline: true, fmt: "{num} {base} {stype}\n{city}\nCo. {st}\n{eircode}" },
    { id: "US_suite_nocomma", country: "US", fmt: "{num} {base} {stype} Suite {unit} {city} {st} {zip}" },
  ],
};
