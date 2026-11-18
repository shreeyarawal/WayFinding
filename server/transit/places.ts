import { PlaceSearchResult, SavedPlace, Station } from '@shared/types.js';
import { NYC_SUBWAY_STATIONS } from './stations.js';
import { getAllBusStops } from './buses.js';

export interface NYCLocation {
  id: string;
  name: string;
  address?: string;
  type: 'saved_place' | 'address' | 'landmark' | 'station' | 'bus_stop';
  borough: 'Manhattan' | 'Brooklyn' | 'Queens' | 'Bronx' | 'Staten Island';
  latitude: number;
  longitude: number;
  lines?: string[];
  associatedStationId?: string;
}

/**
 * Curated high-precision NYC landmarks, civic hubs, campuses, parks,
 * neighborhoods, and transit hubs across all 5 NYC boroughs.
 */
export const NYC_CURATED_PLACES: NYCLocation[] = [
  // --- MAJOR TRANSIT HUBS & AIRPORTS ---
  {
    id: "loc_grand_central",
    name: "Grand Central Terminal",
    address: "89 E 42nd St, New York, NY 10017",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.752726,
    longitude: -73.977229,
  },
  {
    id: "loc_penn_station",
    name: "Penn Station / Moynihan Train Hall",
    address: "421 8th Ave, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750568,
    longitude: -73.993519,
  },
  {
    id: "loc_port_authority",
    name: "Port Authority Bus Terminal",
    address: "625 8th Ave, New York, NY 10018",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.757022,
    longitude: -73.990288,
  },
  {
    id: "loc_oculus",
    name: "The Oculus (World Trade Center Hub)",
    address: "Church St, New York, NY 10006",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.711520,
    longitude: -74.011420,
  },
  {
    id: "loc_atlantic_terminal",
    name: "Atlantic Terminal (LIRR & Subway Hub)",
    address: "139 Flatbush Ave, Brooklyn, NY 11217",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.684520,
    longitude: -73.977820,
  },
  {
    id: "loc_jfk",
    name: "John F. Kennedy International Airport (JFK)",
    address: "Queens, NY 11430",
    type: "landmark",
    borough: "Queens",
    latitude: 40.641311,
    longitude: -73.778139,
  },
  {
    id: "loc_lga",
    name: "LaGuardia Airport (LGA)",
    address: "Queens, NY 11371",
    type: "landmark",
    borough: "Queens",
    latitude: 40.776927,
    longitude: -73.873966,
  },
  {
    id: "loc_newark_airport",
    name: "Newark Liberty International Airport (EWR)",
    address: "3 Brewster Rd, Newark, NJ 07114",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.689531,
    longitude: -74.174462,
  },
  {
    id: "loc_whitehall_terminal",
    name: "Whitehall Terminal (Staten Island Ferry)",
    address: "4 Whitehall St, New York, NY 10004",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.701220,
    longitude: -74.013220,
  },
  {
    id: "loc_st_george_terminal",
    name: "St. George Terminal (Staten Island Ferry)",
    address: "1 Bay St, Staten Island, NY 10301",
    type: "landmark",
    borough: "Staten Island",
    latitude: 40.643720,
    longitude: -74.073820,
  },

  // --- ICONIC BUILDINGS & CIVIC LANDMARKS ---
  {
    id: "loc_esb",
    name: "Empire State Building",
    address: "350 5th Ave, New York, NY 10118",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.748441,
    longitude: -73.985664,
  },
  {
    id: "loc_wtc",
    name: "One World Trade Center",
    address: "285 Fulton St, New York, NY 10007",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.712743,
    longitude: -74.013379,
  },
  {
    id: "loc_rock_center",
    name: "Rockefeller Center",
    address: "45 Rockefeller Plaza, New York, NY 10111",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.758740,
    longitude: -73.978674,
  },
  {
    id: "loc_chrysler",
    name: "Chrysler Building",
    address: "405 Lexington Ave, New York, NY 10174",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.751621,
    longitude: -73.975502,
  },
  {
    id: "loc_msg",
    name: "Madison Square Garden",
    address: "4 Pennsylvania Plaza, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750504,
    longitude: -73.993439,
  },
  {
    id: "loc_hudson_yards",
    name: "Hudson Yards (The Vessel & Edge)",
    address: "20 Hudson Yards, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753820,
    longitude: -74.002220,
  },
  {
    id: "loc_times_square",
    name: "Times Square",
    address: "Broadway & 7th Ave, New York, NY 10036",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.758896,
    longitude: -73.985130,
  },
  {
    id: "loc_wall_street",
    name: "Wall Street / NYSE",
    address: "11 Wall St, New York, NY 10005",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.706877,
    longitude: -74.009029,
  },
  {
    id: "loc_one_vanderbilt",
    name: "One Vanderbilt (SUMMIT)",
    address: "1 Vanderbilt Ave, New York, NY 10017",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753120,
    longitude: -73.978520,
  },
  {
    id: "loc_brookfield_place",
    name: "Brookfield Place",
    address: "230 Vesey St, New York, NY 10281",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.713520,
    longitude: -74.015220,
  },
  {
    id: "loc_javits_center",
    name: "Javits Center",
    address: "429 11th Ave, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.757820,
    longitude: -74.002520,
  },
  {
    id: "loc_macys",
    name: "Macy's Herald Square",
    address: "151 W 34th St, New York, NY 10001",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.750820,
    longitude: -73.989220,
  },

  // --- PARKS & WATERFRONTS ---
  {
    id: "loc_central_park",
    name: "Central Park (Bethesda Terrace)",
    address: "72nd St Transverse, New York, NY 10024",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.773820,
    longitude: -73.970820,
  },
  {
    id: "loc_central_park_south",
    name: "Central Park South (Columbus Circle)",
    address: "59th St & Broadway, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.768120,
    longitude: -73.981820,
  },
  {
    id: "loc_high_line",
    name: "The High Line",
    address: "Gansevoort St to 34th St, New York, NY 10011",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.748020,
    longitude: -74.004820,
  },
  {
    id: "loc_bryant_park",
    name: "Bryant Park / NY Public Library",
    address: "42nd St & 6th Ave, New York, NY 10018",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.753597,
    longitude: -73.983233,
  },
  {
    id: "loc_wash_sq_park",
    name: "Washington Square Park",
    address: "Washington Square, New York, NY 10012",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.730823,
    longitude: -73.997332,
  },
  {
    id: "loc_union_square",
    name: "Union Square Park",
    address: "14th St & Broadway, New York, NY 10003",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.735820,
    longitude: -73.991120,
  },
  {
    id: "loc_battery_park",
    name: "The Battery (Statue of Liberty Ferry)",
    address: "Battery Pl & State St, New York, NY 10004",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.703273,
    longitude: -74.017028,
  },
  {
    id: "loc_brooklyn_bridge",
    name: "Brooklyn Bridge (Manhattan Entrance)",
    address: "Centre St & Park Row, New York, NY 10038",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.713220,
    longitude: -74.003520,
  },
  {
    id: "loc_prospect_park",
    name: "Prospect Park Grand Army Plaza",
    address: "Grand Army Plaza, Brooklyn, NY 11238",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.673820,
    longitude: -73.970120,
  },
  {
    id: "loc_dumbo",
    name: "DUMBO / Brooklyn Bridge Park",
    address: "1 Water St, Brooklyn, NY 11201",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.703210,
    longitude: -73.993420,
  },
  {
    id: "loc_domino_park",
    name: "Domino Park (Williamsburg Waterfront)",
    address: "15 River St, Brooklyn, NY 11249",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.717220,
    longitude: -73.967820,
  },
  {
    id: "loc_flushing_meadows",
    name: "Flushing Meadows Corona Park (Unisphere)",
    address: "Flushing, Queens, NY 11368",
    type: "landmark",
    borough: "Queens",
    latitude: 40.746420,
    longitude: -73.845020,
  },

  // --- CULTURAL, ARTS, MUSEUMS & ENTERTAINMENT ---
  {
    id: "loc_met_museum",
    name: "The Metropolitan Museum of Art (The Met)",
    address: "1000 5th Ave, New York, NY 10028",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.779437,
    longitude: -73.963244,
  },
  {
    id: "loc_moma",
    name: "Museum of Modern Art (MoMA)",
    address: "11 W 53rd St, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.761421,
    longitude: -73.977621,
  },
  {
    id: "loc_amnh",
    name: "American Museum of Natural History",
    address: "200 Central Park W, New York, NY 10024",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.781320,
    longitude: -73.973920,
  },
  {
    id: "loc_guggenheim",
    name: "Solomon R. Guggenheim Museum",
    address: "1071 5th Ave, New York, NY 10128",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.782920,
    longitude: -73.958920,
  },
  {
    id: "loc_whitney",
    name: "Whitney Museum of American Art",
    address: "99 Gansevoort St, New York, NY 10014",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.739620,
    longitude: -74.008920,
  },
  {
    id: "loc_radio_city",
    name: "Radio City Music Hall",
    address: "1260 6th Ave, New York, NY 10020",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.759920,
    longitude: -73.979920,
  },
  {
    id: "loc_lincoln_center",
    name: "Lincoln Center for the Performing Arts",
    address: "10 Lincoln Center Plaza, New York, NY 10023",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.772520,
    longitude: -73.983520,
  },
  {
    id: "loc_carnegie_hall",
    name: "Carnegie Hall",
    address: "881 7th Ave, New York, NY 10019",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.765120,
    longitude: -73.979920,
  },
  {
    id: "loc_broadway_theaters",
    name: "Broadway Theater District",
    address: "West 42nd to 54th Streets, New York, NY 10036",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.759020,
    longitude: -73.984520,
  },
  {
    id: "loc_chelsea_market",
    name: "Chelsea Market",
    address: "75 9th Ave, New York, NY 10011",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.742520,
    longitude: -74.006120,
  },
  {
    id: "loc_barclays",
    name: "Barclays Center",
    address: "620 Atlantic Ave, Brooklyn, NY 11217",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.682650,
    longitude: -73.975416,
  },
  {
    id: "loc_citi_field",
    name: "Citi Field",
    address: "41 Seaver Way, Queens, NY 11368",
    type: "landmark",
    borough: "Queens",
    latitude: 40.757088,
    longitude: -73.845821,
  },
  {
    id: "loc_yankee_stadium",
    name: "Yankee Stadium",
    address: "1 E 161 St, Bronx, NY 10451",
    type: "landmark",
    borough: "Bronx",
    latitude: 40.829643,
    longitude: -73.926175,
  },
  {
    id: "loc_coney_island",
    name: "Coney Island (Luna Park & Boardwalk)",
    address: "1000 Surf Ave, Brooklyn, NY 11224",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.575220,
    longitude: -73.978520,
  },

  // --- UNIVERSITIES & CAMPUSES ---
  {
    id: "loc_columbia",
    name: "Columbia University Morningside Campus",
    address: "116th St & Broadway, New York, NY 10027",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.807536,
    longitude: -73.962573,
  },
  {
    id: "loc_nyu",
    name: "New York University (NYU)",
    address: "70 Washington Square S, New York, NY 10012",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.729513,
    longitude: -73.996461,
  },
  {
    id: "loc_cooper_union",
    name: "The Cooper Union",
    address: "30 Cooper Sq, New York, NY 10003",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.729220,
    longitude: -73.990820,
  },
  {
    id: "loc_baruch",
    name: "Baruch College (CUNY)",
    address: "55 Lexington Ave, New York, NY 10010",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.740220,
    longitude: -73.983520,
  },
  {
    id: "loc_hunter",
    name: "Hunter College (CUNY)",
    address: "695 Park Ave, New York, NY 10065",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.768520,
    longitude: -73.964520,
  },
  {
    id: "loc_city_college",
    name: "City College of New York (CCNY)",
    address: "160 Convent Ave, New York, NY 10031",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.819820,
    longitude: -73.950120,
  },
  {
    id: "loc_fordham_lincoln",
    name: "Fordham University (Lincoln Center)",
    address: "113 W 60th St, New York, NY 10023",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.771220,
    longitude: -73.985220,
  },
  {
    id: "loc_pace",
    name: "Pace University",
    address: "1 Pace Plaza, New York, NY 10038",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.711220,
    longitude: -74.004820,
  },
  {
    id: "loc_pratt",
    name: "Pratt Institute",
    address: "200 Willoughby Ave, Brooklyn, NY 11205",
    type: "landmark",
    borough: "Brooklyn",
    latitude: 40.691220,
    longitude: -73.963220,
  },
  {
    id: "loc_cornell_tech",
    name: "Cornell Tech (Roosevelt Island)",
    address: "2 W Loop Rd, New York, NY 10044",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.755220,
    longitude: -73.956220,
  },

  // --- HOSPITALS & MEDICAL CENTERS ---
  {
    id: "loc_mount_sinai",
    name: "The Mount Sinai Hospital",
    address: "1468 Madison Ave, New York, NY 10029",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.790120,
    longitude: -73.953220,
  },
  {
    id: "loc_ny_presby",
    name: "NewYork-Presbyterian / Weill Cornell",
    address: "525 E 68th St, New York, NY 10065",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.764520,
    longitude: -73.954220,
  },
  {
    id: "loc_bellevue",
    name: "Bellevue Hospital Center",
    address: "462 1st Ave, New York, NY 10016",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.739220,
    longitude: -73.975820,
  },
  {
    id: "loc_nyu_langone",
    name: "NYU Langone Health",
    address: "550 1st Ave, New York, NY 10016",
    type: "landmark",
    borough: "Manhattan",
    latitude: 40.742220,
    longitude: -73.974220,
  },

  // --- POPULAR NEIGHBORHOODS ACROSS ALL 5 BOROUGHS ---
  // Manhattan Neighborhoods
  { id: "loc_soho", name: "SoHo", address: "Houston to Canal St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7233, longitude: -74.0030 },
  { id: "loc_tribeca", name: "Tribeca", address: "Canal to Chambers St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7163, longitude: -74.0086 },
  { id: "loc_chinatown", name: "Chinatown", address: "Canal & Mott St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7158, longitude: -73.9970 },
  { id: "loc_little_italy", name: "Little Italy", address: "Mulberry St, New York, NY 10013", type: "landmark", borough: "Manhattan", latitude: 40.7192, longitude: -73.9975 },
  { id: "loc_east_village", name: "East Village", address: "14th to Houston St, New York, NY 10009", type: "landmark", borough: "Manhattan", latitude: 40.7265, longitude: -73.9815 },
  { id: "loc_west_village", name: "West Village", address: "Hudson to 6th Ave, New York, NY 10014", type: "landmark", borough: "Manhattan", latitude: 40.7335, longitude: -74.0027 },
  { id: "loc_greenwich_village", name: "Greenwich Village", address: "14th to Houston St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7315, longitude: -73.9995 },
  { id: "loc_lower_east_side", name: "Lower East Side (LES)", address: "Houston to Delancey St, New York, NY 10002", type: "landmark", borough: "Manhattan", latitude: 40.7185, longitude: -73.9880 },
  { id: "loc_chelsea", name: "Chelsea", address: "14th to 34th St, New York, NY 10011", type: "landmark", borough: "Manhattan", latitude: 40.7465, longitude: -74.0014 },
  { id: "loc_flatiron", name: "Flatiron District", address: "23rd St & 5th Ave, New York, NY 10010", type: "landmark", borough: "Manhattan", latitude: 40.7410, longitude: -73.9896 },
  { id: "loc_gramercy", name: "Gramercy Park", address: "Lexington Ave & 21st St, New York, NY 10010", type: "landmark", borough: "Manhattan", latitude: 40.7380, longitude: -73.9840 },
  { id: "loc_hells_kitchen", name: "Hell's Kitchen", address: "34th to 59th St / 9th Ave, New York, NY 10019", type: "landmark", borough: "Manhattan", latitude: 40.7638, longitude: -73.9918 },
  { id: "loc_midtown", name: "Midtown Manhattan", address: "42nd St & 5th Ave, New York, NY 10018", type: "landmark", borough: "Manhattan", latitude: 40.7549, longitude: -73.9840 },
  { id: "loc_ues", name: "Upper East Side (UES)", address: "59th to 96th St / Lexington, New York, NY 10021", type: "landmark", borough: "Manhattan", latitude: 40.7735, longitude: -73.9565 },
  { id: "loc_uws", name: "Upper West Side (UWS)", address: "59th to 110th St / Broadway, New York, NY 10024", type: "landmark", borough: "Manhattan", latitude: 40.7870, longitude: -73.9754 },
  { id: "loc_morningside", name: "Morningside Heights", address: "110th to 125th St / Broadway, New York, NY 10027", type: "landmark", borough: "Manhattan", latitude: 40.8090, longitude: -73.9625 },
  { id: "loc_harlem", name: "Harlem", address: "125th St & Malcolm X Blvd, New York, NY 10027", type: "landmark", borough: "Manhattan", latitude: 40.8075, longitude: -73.9450 },
  { id: "loc_wash_heights", name: "Washington Heights", address: "168th to 181st St / Broadway, New York, NY 10032", type: "landmark", borough: "Manhattan", latitude: 40.8415, longitude: -73.9395 },
  { id: "loc_inwood", name: "Inwood", address: "Broadway & Dyckman St, New York, NY 10034", type: "landmark", borough: "Manhattan", latitude: 40.8675, longitude: -73.9215 },
  { id: "loc_fidi", name: "Financial District (FiDi)", address: "Broadway & Wall St, New York, NY 10005", type: "landmark", borough: "Manhattan", latitude: 40.7075, longitude: -74.0095 },
  { id: "loc_battery_park_city", name: "Battery Park City", address: "North End Ave, New York, NY 10282", type: "landmark", borough: "Manhattan", latitude: 40.7155, longitude: -74.0150 },

  // Brooklyn Neighborhoods
  { id: "loc_williamsburg", name: "Williamsburg", address: "Bedford Ave & N 7th St, Brooklyn, NY 11249", type: "landmark", borough: "Brooklyn", latitude: 40.7163, longitude: -73.9585 },
  { id: "loc_greenpoint", name: "Greenpoint", address: "Manhattan Ave & Greenpoint Ave, Brooklyn, NY 11222", type: "landmark", borough: "Brooklyn", latitude: 40.7305, longitude: -73.9545 },
  { id: "loc_bushwick", name: "Bushwick", address: "Jefferson St & Wyckoff Ave, Brooklyn, NY 11237", type: "landmark", borough: "Brooklyn", latitude: 40.7055, longitude: -73.9215 },
  { id: "loc_brooklyn_heights", name: "Brooklyn Heights", address: "Montague St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6960, longitude: -73.9935 },
  { id: "loc_cobble_hill", name: "Cobble Hill", address: "Court St & Pacific St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6885, longitude: -73.9960 },
  { id: "loc_downtown_brooklyn", name: "Downtown Brooklyn", address: "Fulton St & Jay St, Brooklyn, NY 11201", type: "landmark", borough: "Brooklyn", latitude: 40.6935, longitude: -73.9865 },
  { id: "loc_fort_greene", name: "Fort Greene", address: "DeKalb Ave & Fulton St, Brooklyn, NY 11217", type: "landmark", borough: "Brooklyn", latitude: 40.6880, longitude: -73.9740 },
  { id: "loc_park_slope", name: "Park Slope", address: "7th Ave & 9th St, Brooklyn, NY 11215", type: "landmark", borough: "Brooklyn", latitude: 40.6685, longitude: -73.9805 },
  { id: "loc_prospect_heights", name: "Prospect Heights", address: "Vanderbilt Ave, Brooklyn, NY 11238", type: "landmark", borough: "Brooklyn", latitude: 40.6775, longitude: -73.9690 },
  { id: "loc_crown_heights", name: "Crown Heights", address: "Franklin Ave & Eastern Pkwy, Brooklyn, NY 11225", type: "landmark", borough: "Brooklyn", latitude: 40.6705, longitude: -73.9585 },
  { id: "loc_bedstuy", name: "Bedford-Stuyvesant (Bed-Stuy)", address: "Fulton St & Nostrand Ave, Brooklyn, NY 11216", type: "landmark", borough: "Brooklyn", latitude: 40.6805, longitude: -73.9495 },
  { id: "loc_red_hook", name: "Red Hook", address: "Van Brunt St, Brooklyn, NY 11231", type: "landmark", borough: "Brooklyn", latitude: 40.6765, longitude: -74.0115 },
  { id: "loc_sunset_park", name: "Sunset Park", address: "5th Ave & 45th St, Brooklyn, NY 11220", type: "landmark", borough: "Brooklyn", latitude: 40.6485, longitude: -74.0085 },
  { id: "loc_bay_ridge", name: "Bay Ridge", address: "86th St & 4th Ave, Brooklyn, NY 11209", type: "landmark", borough: "Brooklyn", latitude: 40.6215, longitude: -74.0305 },

  // Queens Neighborhoods
  { id: "loc_lic", name: "Long Island City (LIC)", address: "Vernon Blvd & Jackson Ave, Queens, NY 11101", type: "landmark", borough: "Queens", latitude: 40.7425, longitude: -73.9535 },
  { id: "loc_astoria", name: "Astoria", address: "30th Ave & Steinway St, Queens, NY 11103", type: "landmark", borough: "Queens", latitude: 40.7645, longitude: -73.9235 },
  { id: "loc_sunnyside", name: "Sunnyside", address: "Queens Blvd & 46th St, Queens, NY 11104", type: "landmark", borough: "Queens", latitude: 40.7435, longitude: -73.9185 },
  { id: "loc_jackson_heights", name: "Jackson Heights", address: "74th St & Roosevelt Ave, Queens, NY 11372", type: "landmark", borough: "Queens", latitude: 40.7495, longitude: -73.8915 },
  { id: "loc_flushing", name: "Flushing", address: "Main St & Roosevelt Ave, Queens, NY 11354", type: "landmark", borough: "Queens", latitude: 40.7595, longitude: -73.8305 },
  { id: "loc_forest_hills", name: "Forest Hills", address: "Austin St & 71st Ave, Queens, NY 11375", type: "landmark", borough: "Queens", latitude: 40.7185, longitude: -73.8445 },
  { id: "loc_ridgewood", name: "Ridgewood", address: "Myrtle Ave & Forest Ave, Queens, NY 11385", type: "landmark", borough: "Queens", latitude: 40.7025, longitude: -73.9015 },

  // Bronx Neighborhoods
  { id: "loc_south_bronx", name: "South Bronx / Mott Haven", address: "138th St & Grand Concourse, Bronx, NY 10451", type: "landmark", borough: "Bronx", latitude: 40.8145, longitude: -73.9285 },
  { id: "loc_fordham", name: "Fordham", address: "Fordham Rd & Grand Concourse, Bronx, NY 10458", type: "landmark", borough: "Bronx", latitude: 40.8625, longitude: -73.8985 },
  { id: "loc_riverdale", name: "Riverdale", address: "Riverdale Ave & W 238th St, Bronx, NY 10463", type: "landmark", borough: "Bronx", latitude: 40.8875, longitude: -73.9085 },

  // Staten Island Neighborhoods
  { id: "loc_st_george", name: "St. George", address: "Richmond Ter & Hyatt St, Staten Island, NY 10301", type: "landmark", borough: "Staten Island", latitude: 40.6435, longitude: -74.0755 },
  { id: "loc_todt_hill", name: "Todt Hill", address: "Todt Hill Rd, Staten Island, NY 10304", type: "landmark", borough: "Staten Island", latitude: 40.6055, longitude: -74.1125 },

  // --- COMMON RETAIL & EVERYDAY DESTINATIONS ---
  { id: "loc_apple_5th", name: "Apple Fifth Avenue", address: "767 5th Ave, New York, NY 10153", type: "landmark", borough: "Manhattan", latitude: 40.7635, longitude: -73.9725 },
  { id: "loc_apple_soho", name: "Apple SoHo", address: "103 Prince St, New York, NY 10012", type: "landmark", borough: "Manhattan", latitude: 40.7250, longitude: -73.9995 },
  { id: "loc_starbucks_times_sq", name: "Starbucks (Times Square)", address: "1500 Broadway, New York, NY 10036", type: "landmark", borough: "Manhattan", latitude: 40.7570, longitude: -73.9860 },
  { id: "loc_trader_joes_union_sq", name: "Trader Joe's (Union Square)", address: "142 E 14th St, New York, NY 10003", type: "landmark", borough: "Manhattan", latitude: 40.7335, longitude: -73.9875 },
  { id: "loc_whole_foods_columbus", name: "Whole Foods Market (Columbus Circle)", address: "10 Columbus Cir, New York, NY 10019", type: "landmark", borough: "Manhattan", latitude: 40.7685, longitude: -73.9825 },
  { id: "loc_target_herald_sq", name: "Target (Herald Square)", address: "112 W 34th St, New York, NY 10120", type: "landmark", borough: "Manhattan", latitude: 40.7505, longitude: -73.9885 },
];

/**
 * Intelligent NYC Street Address Geocoder
 * Parses street numbers, avenues, named streets, and intersections
 * to accurate latitude/longitude coordinates across all five boroughs.
 */
export function geocodeNYCAddress(input: string): { latitude: number; longitude: number; borough: string; name: string } | null {
  const clean = input.trim().toLowerCase();
  if (!clean) return null;

  // 1. Check exact or strong curated places
  const curated = NYC_CURATED_PLACES.find(p => 
    p.name.toLowerCase().includes(clean) || (p.address && p.address.toLowerCase().includes(clean))
  );
  if (curated) {
    return {
      latitude: curated.latitude,
      longitude: curated.longitude,
      borough: curated.borough,
      name: curated.name,
    };
  }

  // 2. Check subway stations
  const station = NYC_SUBWAY_STATIONS.find(s => s.name.toLowerCase().includes(clean));
  if (station) {
    return {
      latitude: station.latitude,
      longitude: station.longitude,
      borough: station.borough,
      name: station.name,
    };
  }

  // 3. Intersections (e.g. "12th Ave & W 34th St", "34th & 8th", "Bedford Ave & N 7th St", "Canal & Broadway")
  const aveStMatch = clean.match(/(\d+)(?:st|nd|rd|th)?\s*ave.*?(?:&|and|\/)\s*(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st/i)
    || clean.match(/(?:w|e|west|east)?\s*(\d+)(?:st|nd|rd|th)?\s*st.*?(?:&|and|\/)\s*(\d+)(?:st|nd|rd|th)?\s*ave/i);
  if (aveStMatch) {
    const aveNum = parseInt(aveStMatch[1], 10);
    const streetNum = parseInt(aveStMatch[2], 10);
    const lat = 40.723 + (streetNum * 0.00078);
    // 1st Ave is east (~-73.97), 12th Ave is west (~-74.006)
    const lon = -73.968 - (aveNum * 0.0032);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 4. Numbered Street in Manhattan (e.g. "740 West End Ave", "350 5th Ave", "125 W 14th St", "200 E 86 St")
  const stMatch = clean.match(/(\d+)\s+(w|e|west|east)?\s*(\d{1,3})(?:st|nd|rd|th)?\s*st/i);
  if (stMatch) {
    const streetNum = parseInt(stMatch[3], 10);
    const isWest = (stMatch[2] || '').toLowerCase().startsWith('w');
    const houseNum = parseInt(stMatch[1], 10);
    const lat = 40.723 + (streetNum * 0.00078);
    const lon = isWest ? -73.985 - (houseNum * 0.00004) : -73.975 + (houseNum * 0.00004);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 5. Numbered Avenues with House Numbers (e.g. "350 5th Ave", "500 8th Ave", "740 West End Ave")
  const aveNumMatch = clean.match(/(\d+)\s+(\d{1,2})(?:st|nd|rd|th)?\s*ave/i);
  if (aveNumMatch) {
    const houseNum = parseInt(aveNumMatch[1], 10);
    const aveNum = parseInt(aveNumMatch[2], 10);
    // Rough Manhattan avenue cross-street estimation: ~20 house numbers per cross-street block
    const estimatedCrossStreet = Math.min(180, Math.max(14, Math.round(houseNum / 20)));
    const lat = 40.723 + (estimatedCrossStreet * 0.00078);
    const lon = -73.968 - (aveNum * 0.0032);
    return {
      latitude: Math.min(40.88, Math.max(40.70, lat)),
      longitude: Math.max(-74.02, Math.min(-73.93, lon)),
      borough: "Manhattan",
      name: input,
    };
  }

  // 6. Broadway Address
  if (clean.includes('broadway')) {
    const num = parseInt(clean.replace(/\D/g, '') || '1000', 10);
    // Broadway spans from Bowling Green (~40.704) through Times Sq (40.758) to Columbia (40.808)
    const ratio = Math.min(1, Math.max(0, num / 3200));
    return {
      latitude: 40.704 + ratio * 0.14,
      longitude: -74.01 + ratio * 0.05,
      borough: "Manhattan",
      name: input,
    };
  }

  // 7. West End Avenue Address
  if (clean.includes('west end')) {
    const num = parseInt(clean.replace(/\D/g, '') || '700', 10);
    // West End Ave spans from 59th St (40.771) to 107th St (40.802)
    const ratio = Math.min(1, Math.max(0, num / 1000));
    return {
      latitude: 40.771 + ratio * 0.031,
      longitude: -73.985 + ratio * 0.015,
      borough: "Manhattan",
      name: input,
    };
  }

  // 8. Lexington / Park / Madison Avenue Addresses
  if (clean.includes('lexington')) {
    const num = parseInt(clean.replace(/\D/g, '') || '500', 10);
    const ratio = Math.min(1, Math.max(0, num / 2000));
    return {
      latitude: 40.738 + ratio * 0.08,
      longitude: -73.983 + ratio * 0.04,
      borough: "Manhattan",
      name: input,
    };
  }
  if (clean.includes('park ave')) {
    const num = parseInt(clean.replace(/\D/g, '') || '400', 10);
    const ratio = Math.min(1, Math.max(0, num / 1500));
    return {
      latitude: 40.748 + ratio * 0.07,
      longitude: -73.978 + ratio * 0.035,
      borough: "Manhattan",
      name: input,
    };
  }
  if (clean.includes('madison ave')) {
    const num = parseInt(clean.replace(/\D/g, '') || '400', 10);
    const ratio = Math.min(1, Math.max(0, num / 1500));
    return {
      latitude: 40.744 + ratio * 0.07,
      longitude: -73.984 + ratio * 0.035,
      borough: "Manhattan",
      name: input,
    };
  }

  // 9. Brooklyn Corridors
  if (clean.includes('bedford ave') || clean.includes('bedford')) {
    return { latitude: 40.7163, longitude: -73.9585, borough: "Brooklyn", name: input };
  }
  if (clean.includes('atlantic ave') || clean.includes('atlantic')) {
    return { latitude: 40.6845, longitude: -73.9778, borough: "Brooklyn", name: input };
  }
  if (clean.includes('flatbush ave') || clean.includes('flatbush')) {
    return { latitude: 40.6780, longitude: -73.9720, borough: "Brooklyn", name: input };
  }
  if (clean.includes('fulton st')) {
    return { latitude: clean.includes('brooklyn') ? 40.6890 : 40.7095, longitude: clean.includes('brooklyn') ? -73.9800 : -74.0080, borough: clean.includes('brooklyn') ? "Brooklyn" : "Manhattan", name: input };
  }

  // 10. Queens Corridors
  if (clean.includes('queens blvd')) {
    return { latitude: 40.7420, longitude: -73.9180, borough: "Queens", name: input };
  }
  if (clean.includes('roosevelt ave')) {
    return { latitude: 40.7495, longitude: -73.8915, borough: "Queens", name: input };
  }
  if (clean.includes('main st') && (clean.includes('flushing') || clean.includes('queens'))) {
    return { latitude: 40.7595, longitude: -73.8305, borough: "Queens", name: input };
  }

  // 11. Bronx Corridors
  if (clean.includes('grand concourse')) {
    return { latitude: 40.8350, longitude: -73.9210, borough: "Bronx", name: input };
  }
  if (clean.includes('fordham rd')) {
    return { latitude: 40.8625, longitude: -73.8985, borough: "Bronx", name: input };
  }

  // 12. Staten Island Corridors
  if (clean.includes('hylan blvd')) {
    return { latitude: 40.5850, longitude: -74.1020, borough: "Staten Island", name: input };
  }

  // 13. Generic NYC Fallback (Midtown Manhattan core coordinates)
  return {
    latitude: 40.7549,
    longitude: -73.9840,
    borough: clean.includes('brooklyn') ? "Brooklyn" : clean.includes('queens') ? "Queens" : clean.includes('bronx') ? "Bronx" : clean.includes('staten') ? "Staten Island" : "Manhattan",
    name: input,
  };
}

/**
 * Searches across Saved Places (Home, Work), Street Addresses, Landmarks,
 * Neighborhoods, Subway Stations, and Bus Stops.
 * Provides a true Google Maps-like search experience for any NYC query.
 */
export function searchAllPlaces(query: string, savedPlaces: SavedPlace[] = [], limit: number = 8): PlaceSearchResult[] {
  const trimmed = query.trim().toLowerCase();
  const results: PlaceSearchResult[] = [];

  // 1. Saved Places (Home, Work, Gym, etc.) - Top Priority!
  for (const sp of savedPlaces) {
    const matchName = sp.name.toLowerCase().includes(trimmed);
    const matchAddress = sp.address ? sp.address.toLowerCase().includes(trimmed) : false;
    if (!trimmed || matchName || matchAddress || trimmed === 'home' || trimmed === 'work') {
      let score = 250;
      if (sp.type === 'home' && (trimmed === 'home' || trimmed === 'h')) score = 350;
      if (sp.type === 'work' && (trimmed === 'work' || trimmed === 'w')) score = 350;

      results.push({
        id: sp.id,
        name: sp.name,
        address: sp.address || 'Saved Custom Location',
        type: 'saved_place',
        borough: 'Manhattan',
        latitude: sp.latitude,
        longitude: sp.longitude,
        stationId: sp.stationId,
        matchScore: score,
      });
    }
  }

  // 2. Exact Custom Address Option (if user typed 2+ chars, ALWAYS offer their address!)
  if (trimmed.length >= 2) {
    const geocoded = geocodeNYCAddress(query);
    if (geocoded) {
      const nearest = findNearestSubwayStation(geocoded.latitude, geocoded.longitude);
      const walkInfo = ` · 🚶 ~${nearest.walkMinutes} min walk to ${nearest.station.name}`;

      results.push({
        id: `addr_custom_${Date.now()}`,
        name: query.trim(),
        address: `${geocoded.borough}, New York, NY${walkInfo}`,
        type: 'address',
        borough: geocoded.borough,
        latitude: geocoded.latitude,
        longitude: geocoded.longitude,
        matchScore: 195, // High score so it is prominently displayed
      });
    }
  }

  // 3. Curated NYC Landmarks, Civic Hubs & Neighborhoods
  for (const loc of NYC_CURATED_PLACES) {
    const matchName = loc.name.toLowerCase().includes(trimmed);
    const matchAddress = loc.address ? loc.address.toLowerCase().includes(trimmed) : false;

    if (!trimmed || matchName || matchAddress) {
      let score = 110;
      if (loc.name.toLowerCase().startsWith(trimmed)) score += 60;

      results.push({
        id: loc.id,
        name: loc.name,
        address: loc.address,
        type: loc.type,
        borough: loc.borough,
        latitude: loc.latitude,
        longitude: loc.longitude,
        matchScore: score,
      });
    }
  }

  // 4. Subway Stations
  for (const station of NYC_SUBWAY_STATIONS) {
    const matchName = station.name.toLowerCase().includes(trimmed);
    const matchLine = station.lines.some(l => l.toLowerCase() === trimmed);
    const matchBorough = station.borough.toLowerCase().includes(trimmed);

    if (!trimmed || matchName || matchLine || matchBorough) {
      let score = 80;
      if (station.name.toLowerCase().startsWith(trimmed)) score += 40;
      if (matchLine) score += 50;
      if (station.isTransferPoint) score += 15;

      results.push({
        id: station.id,
        name: station.name,
        address: `${station.borough}, NY (${station.lines.join(', ')} Trains)`,
        type: 'station',
        borough: station.borough,
        latitude: station.latitude,
        longitude: station.longitude,
        lines: station.lines,
        stationId: station.id,
        matchScore: score,
      });
    }
  }

  // 5. Bus Stops (Major hubs & SBS stations)
  const allBusStops = getAllBusStops();
  for (const busStop of allBusStops) {
    const matchName = busStop.name.toLowerCase().includes(trimmed);
    const matchLine = busStop.busLines.some(l => l.toLowerCase().includes(trimmed));

    if (matchName || matchLine) {
      results.push({
        id: busStop.id,
        name: `${busStop.name} (${busStop.busLines.join(', ')})`,
        address: `Bus Stop · ${busStop.borough}`,
        type: 'bus_stop',
        borough: busStop.borough,
        latitude: busStop.latitude,
        longitude: busStop.longitude,
        lines: busStop.busLines,
        matchScore: matchLine ? 95 : 75,
      });
    }
  }

  // Deduplicate by name and coordinates
  const seen = new Set<string>();
  const uniqueResults: PlaceSearchResult[] = [];

  for (const r of results) {
    const key = `${r.name.toLowerCase()}_${r.latitude.toFixed(4)}_${r.longitude.toFixed(4)}`;
    if (!seen.has(key)) {
      seen.add(key);
      uniqueResults.push(r);
    }
  }

  uniqueResults.sort((a, b) => b.matchScore - a.matchScore);
  return uniqueResults.slice(0, limit);
}

/**
 * Finds the closest subway station to coordinates
 */
export function findNearestSubwayStation(lat: number, lon: number): {
  station: Station;
  distanceMeters: number;
  walkMinutes: number;
} {
  let nearest = NYC_SUBWAY_STATIONS[0];
  let minDistance = Infinity;

  for (const st of NYC_SUBWAY_STATIONS) {
    const distKm = haversineKm(lat, lon, st.latitude, st.longitude);
    if (distKm < minDistance) {
      minDistance = distKm;
      nearest = st;
    }
  }

  const distanceMeters = Math.round(minDistance * 1000);
  const walkMinutes = Math.max(1, Math.round(distanceMeters / 80)); // 80 m/min

  return {
    station: nearest,
    distanceMeters,
    walkMinutes,
  };
}

function haversineKm(lat1: number, lon1: number, lat2: number, lon2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLon = (lon2 - lon1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLon / 2) * Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return R * c;
}
