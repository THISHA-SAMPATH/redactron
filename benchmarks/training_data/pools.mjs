// Value pools for the Phase 3 step 2 synthetic TRAINING generator.
// Written independently of the evaluation corpus (benchmarks/js/corpus.mjs is not imported, and none
// of its names, streets, cities or domains are reused; tests/trainingData.test.js checks this against
// the evaluation data). All values are synthetic: names are common given/family names combined at
// random, numbers are random, and cities are real place names used only as address components.
//
// Every pool is split train / dev / gval with assign(): index i → i % 5 in {0,1,2} train, 3 dev, 4 gval.

export const SPLITS = ["train", "dev", "gval"];
export const assign = list => Object.fromEntries(SPLITS.map(s => [s, list.filter((_, i) => (i % 5 < 3 ? "train" : i % 5 === 3 ? "dev" : "gval") === s)]));

export const FIRST_NAMES = [
  "Aarav", "Bhavna", "Chiara", "Dmitri", "Efua", "Fatima", "Gustavo", "Hana", "Ifeoma", "Jasper",
  "Kavya", "Lorenzo", "Mei", "Nikhil", "Oluwaseun", "Pavel", "Quentin", "Ragnhild", "Saanvi", "Tariq",
  "Ugo", "Valentina", "Wanjiru", "Xavier", "Yusuf", "Zeynep", "Abebe", "Beatriz", "Cormac", "Deepika",
  "Emeka", "Freya", "Gideon", "Harini", "Ingrid", "Jamal", "Keiko", "Lakshmi", "Malik", "Niamh",
  "Oskar", "Parisa", "Ravi", "Siobhan", "Thandiwe", "Uma", "Vikram", "Wei", "Yara", "Zoltan",
  "Adaeze", "Bjorn", "Camila", "Darius", "Esme", "Farhan", "Gaurav", "Hiroshi", "Ilse", "Joaquin",
  "Kwame", "Lucia", "Mohammed", "Nkechi", "Orla", "Pradeep", "Rania", "Sven", "Tanvi", "Uriel",
  "Vera", "Wiremu", "Ximena", "Yuki", "Zainab", "Anjali", "Bogdan", "Catalina", "Eitan", "Fiona",
];

export const LAST_NAMES = [
  "Adeyemi", "Banerjee", "Castellanos", "Dimitriou", "Eriksen", "Fernandes", "Gonzaga", "Hoang", "Ishikawa", "Jovanovic",
  "Kowalczyk", "Lindqvist", "Mukherjee", "Nakamura", "O'Brien", "Pereira", "Quispe", "Rahman", "Sandoval", "Takahashi",
  "Umarov", "Vasquez", "Wójcik", "Xu", "Yilmaz", "Zhou", "Achebe", "Bhattacharya", "Chowdhury", "Delacroix",
  "Esposito", "Fitzgerald", "Gallagher", "Hashemi", "Ivanova", "Jaramillo", "Kariuki", "Laurent", "Mahlangu", "Nguyen",
  "Oyelaran", "Pillai", "Quinn", "Ramaswamy", "Sato", "Thorsen", "Ulloa", "Varga", "Waweru", "Yamamoto",
  "Zielinski", "Agarwal", "Brennan", "Chaudhary", "Duarte", "Ekwueme", "Fontaine", "Gupta", "Halvorsen", "Iqbal",
  "Joshi", "Kiplagat", "Lungu", "Mwangi", "Nikolaidis", "Obi", "Pacheco", "Rasmussen", "Sharma", "Tran",
  "Ruiz-Delgado", "van der Berg", "de Souza", "Al-Masri", "Ó Faoláin", "MacLeod", "D'Angelo", "Abubakar", "Bianchi", "Kulkarni",
];

export const TITLES = ["Dr. ", "Ms. ", "Mr. ", "Mrs. ", "Prof. ", "Mx. "];

// English-language street base names (none is a common given name, none is an evaluation street).
export const STREET_BASES = [
  "Alder", "Birchwood", "Copperfield", "Dunmore", "Elmhurst", "Foxglove", "Glenview", "Hawthorn", "Ironbridge", "Juniper",
  "Larkspur", "Millbrook", "Northgate", "Oakridge", "Primrose", "Quarry", "Riverside", "Sandpiper", "Thistle", "Upland",
  "Vicarage", "Yarrow", "Ashdown", "Bracken", "Clover", "Driftwood", "Everton", "Fairhaven", "Greenacre", "Kestrel",
  "Meadowbank", "Nettlefield", "Orchard", "Pinecrest", "Rosemount", "Saffron", "Tamarind", "Underhill", "Gulmohar", "Jacaranda",
  "Magnolia", "Poplar", "Redwood", "Sycamore", "Chestnut", "Bluebell", "Ashoka", "Peepal", "Coral", "Seaview",
];
export const STREET_TYPES = ["Street", "Road", "Avenue", "Lane", "Drive", "Court", "Terrace", "Close", "Boulevard", "Place", "Crescent", "Row", "Parade", "Grove", "Way"];
export const GERMAN_STREETS = ["Linden", "Ahorn", "Birken", "Kastanien", "Mühlen", "Garten", "Schul", "Wiesen", "Kirch", "Brunnen", "Rosen", "Feld", "Eichen", "Tannen", "Berg"];
export const GERMAN_SUFFIXES = ["straße", "weg", "allee", "gasse", "ring"];
export const SG_AREAS = ["Bedok North", "Tampines", "Jurong West", "Toa Payoh", "Yishun", "Clementi", "Hougang", "Serangoon", "Pasir Ris", "Woodlands"];
export const IN_LOCALITIES = ["Gandhi Nagar", "Shanti Vihar", "Ram Nagar", "Model Town", "Indira Colony", "Saket Enclave", "Vidya Nagar", "Patel Layout", "Laxmi Puram", "Nehru Park", "Shivaji Peth", "Anand Bagh", "Green Park Extension", "Sector 14", "Teachers Colony"];
export const BUILDINGS = ["Sunrise Residency", "Orchid Towers", "Palm Court", "Silver Oak Apartments", "Riverbend House", "Maple Heights", "Coral Bay Flats", "Ashwood Mansions", "Kingfisher Block", "Lighthouse Court"];

export const CITIES = {
  US: [["Tacoma", "WA"], ["Dayton", "OH"], ["Boise", "ID"], ["Raleigh", "NC"], ["Tucson", "AZ"], ["Albany", "NY"], ["Fresno", "CA"], ["Omaha", "NE"], ["Madison", "WI"], ["Savannah", "GA"], ["Spokane", "WA"], ["Lansing", "MI"], ["Provo", "UT"], ["Duluth", "MN"], ["Mobile", "AL"]],
  UK: [["Norwich"], ["Exeter"], ["Carlisle"], ["Dundee"], ["Swansea"], ["Lincoln"], ["Bath"], ["Durham"], ["Inverness"], ["Truro"], ["Wrexham"], ["Lancaster"], ["Salisbury"], ["Stirling"], ["Hereford"]],
  IN: [["Nagpur", "Maharashtra"], ["Coimbatore", "Tamil Nadu"], ["Vadodara", "Gujarat"], ["Bhopal", "Madhya Pradesh"], ["Lucknow", "Uttar Pradesh"], ["Guwahati", "Assam"], ["Thrissur", "Kerala"], ["Mangaluru", "Karnataka"], ["Ludhiana", "Punjab"], ["Ranchi", "Jharkhand"], ["Visakhapatnam", "Andhra Pradesh"], ["Dehradun", "Uttarakhand"], ["Udaipur", "Rajasthan"], ["Nashik", "Maharashtra"], ["Madurai", "Tamil Nadu"]],
  CA: [["Moncton", "NB"], ["Kelowna", "BC"], ["Regina", "SK"], ["Sudbury", "ON"], ["Lethbridge", "AB"], ["Sherbrooke", "QC"], ["Kamloops", "BC"], ["Saskatoon", "SK"], ["Fredericton", "NB"], ["Guelph", "ON"]],
  AU: [["Geelong", "VIC"], ["Toowoomba", "QLD"], ["Wollongong", "NSW"], ["Ballarat", "VIC"], ["Cairns", "QLD"], ["Launceston", "TAS"], ["Bunbury", "WA"], ["Dubbo", "NSW"], ["Mildura", "VIC"], ["Mackay", "QLD"]],
  DE: [["Freiburg"], ["Rostock"], ["Kassel"], ["Erfurt"], ["Ulm"], ["Bamberg"], ["Lübeck"], ["Passau"], ["Görlitz"], ["Trier"]],
  IE: [["Galway", "Galway"], ["Sligo", "Sligo"], ["Kilkenny", "Kilkenny"], ["Tralee", "Kerry"], ["Athlone", "Westmeath"], ["Ennis", "Clare"], ["Navan", "Meath"], ["Mallow", "Cork"], ["Carlow", "Carlow"], ["Letterkenny", "Donegal"]],
  SG: [["Singapore"]],
};

// Unlabelled look-alike pools for hard negatives.
export const ORGS = [
  "Brightwater Analytics", "Kestrel & Finch LLP", "Saltmarsh Logistics", "Blue Heron Dental", "Copperline Telecom",
  "Granite Peak Insurance", "Halcyon Foods", "Ironleaf Software", "Juniper Lane Bakery", "Lumen & Oak Studio",
  "Marlowe Freight", "Quillfeather Books", "Redfern Capital", "Hamilton & Reyes Solicitors", "Okonkwo Brothers Builders",
  "Silverbirch Pharmacy", "Tidewater Engineering", "Vantage Point Realty", "Wildflower Nursery", "Zephyr Airlines",
  "Morgan Ashby Partners", "Harper Lane Clinic", "Stirling & Wade Accountants", "Fairhaven Motors", "Grace Street Cafe",
];
export const PLACES = ["Tallinn", "Valparaíso", "Kyoto", "Marrakesh", "Reykjavík", "Hobart", "Cusco", "Tbilisi", "Zanzibar", "Bergen", "Porto", "Hanoi", "Windhoek", "Ljubljana", "Ushuaia"];
export const PRODUCTS = ["Aster X2 router", "Nimbus 7 tablet", "Kodiak 4-person tent", "Pebble kettle", "Orbit smart lock", "Tundra jacket", "Lumio desk lamp", "Vela e-bike", "Cobalt headphones", "Fern air purifier"];
export const ROOMS = ["Kingfisher", "Atlas", "B-214", "Orion", "3.07", "Willowbrook suite", "Board Room 2", "Lab C", "Ganges", "Studio 5"];

// Password word material (no evaluation password stems).
export const PASSWORD_WORDS = [
  "lantern", "pebble", "orchid", "glacier", "saffron", "comet", "harbour", "velvet", "thunder", "maple",
  "quartz", "nectar", "falconry", "meadow", "ember", "cobalt", "tundra", "cinder", "lagoon", "bramble",
  "zephyr", "walnut", "sparrow", "granite", "kingfisher", "mistral", "obsidian", "paprika", "rhubarb", "sequoia",
];
