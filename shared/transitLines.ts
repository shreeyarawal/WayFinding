export const NYC_TRANSIT_LINES: Record<string, {
  name: string;
  color: string;
  textColor: string;
  division: 'IRT' | 'BMT' | 'IND' | 'SIR';
  trunkGroup: string;
  displaySymbol?: string;
}> = {
  "1": { name: "1 Broadway - 7 Avenue Local", color: "#EE352E", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Broadway-7th" },
  "2": { name: "2 7 Avenue Express", color: "#EE352E", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Broadway-7th" },
  "3": { name: "3 7 Avenue Express", color: "#EE352E", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Broadway-7th" },
  "4": { name: "4 Lexington Avenue Express", color: "#00933C", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Lexington" },
  "5": { name: "5 Lexington Avenue Express", color: "#00933C", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Lexington" },
  "6": { name: "6 Lexington Avenue Local", color: "#00933C", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Lexington" },
  "6X": { name: "6 Lexington Avenue Express", color: "#00933C", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Lexington", displaySymbol: "6◆" },
  "7": { name: "7 Flushing Local", color: "#B933AD", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Flushing" },
  "7X": { name: "7 Flushing Express", color: "#B933AD", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Flushing", displaySymbol: "7◆" },
  "A": { name: "A 8 Avenue Express", color: "#0039A6", textColor: "#FFFFFF", division: "IND", trunkGroup: "8th-Av" },
  "C": { name: "C 8 Avenue Local", color: "#0039A6", textColor: "#FFFFFF", division: "IND", trunkGroup: "8th-Av" },
  "E": { name: "E 8 Avenue Local", color: "#0039A6", textColor: "#FFFFFF", division: "IND", trunkGroup: "8th-Av" },
  "B": { name: "B 6 Avenue Express", color: "#FF6319", textColor: "#FFFFFF", division: "IND", trunkGroup: "6th-Av" },
  "D": { name: "D 6 Avenue Express", color: "#FF6319", textColor: "#FFFFFF", division: "IND", trunkGroup: "6th-Av" },
  "F": { name: "F 6 Avenue Local", color: "#FF6319", textColor: "#FFFFFF", division: "IND", trunkGroup: "6th-Av" },
  "FX": { name: "F Brooklyn Express", color: "#FF6319", textColor: "#FFFFFF", division: "IND", trunkGroup: "6th-Av", displaySymbol: "F◆" },
  "M": { name: "M 6 Avenue Local", color: "#FF6319", textColor: "#FFFFFF", division: "IND", trunkGroup: "6th-Av" },
  "G": { name: "G Brooklyn-Queens Crosstown", color: "#6CBE45", textColor: "#FFFFFF", division: "IND", trunkGroup: "Crosstown" },
  "J": { name: "J Nassau Street Local", color: "#996633", textColor: "#FFFFFF", division: "BMT", trunkGroup: "Nassau" },
  "Z": { name: "Z Nassau Street Express", color: "#996633", textColor: "#FFFFFF", division: "BMT", trunkGroup: "Nassau" },
  "L": { name: "L 14 Street-Canarsie Local", color: "#A7A9AC", textColor: "#FFFFFF", division: "BMT", trunkGroup: "14th-St" },
  "N": { name: "N Broadway Express", color: "#FCCC0A", textColor: "#000000", division: "BMT", trunkGroup: "Broadway" },
  "Q": { name: "Q Broadway Express", color: "#FCCC0A", textColor: "#000000", division: "BMT", trunkGroup: "Broadway" },
  "R": { name: "R Broadway Local", color: "#FCCC0A", textColor: "#000000", division: "BMT", trunkGroup: "Broadway" },
  "W": { name: "W Broadway Local", color: "#FCCC0A", textColor: "#000000", division: "BMT", trunkGroup: "Broadway" },
  "S": { name: "S Shuttle", color: "#808183", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Shuttle" },
  "GS": { name: "S 42 St Shuttle", color: "#808183", textColor: "#FFFFFF", division: "IRT", trunkGroup: "Shuttle", displaySymbol: "S" },
  "FS": { name: "S Franklin Av Shuttle", color: "#808183", textColor: "#FFFFFF", division: "BMT", trunkGroup: "Shuttle", displaySymbol: "S" },
  "H": { name: "S Rockaway Park Shuttle", color: "#808183", textColor: "#FFFFFF", division: "IND", trunkGroup: "Shuttle", displaySymbol: "S" },
  "SIR": { name: "Staten Island Railway", color: "#0039A6", textColor: "#FFFFFF", division: "SIR", trunkGroup: "SIR", displaySymbol: "SI" },
  "SI": { name: "Staten Island Railway", color: "#0039A6", textColor: "#FFFFFF", division: "SIR", trunkGroup: "SIR", displaySymbol: "SI" },
};
