// The sentence that a form says about a password. One that comes under every other Note is
// soon read by nobody, so this holds what it does with everyday Notes, all made up.
import { describe, expect, it } from "vitest";
import { looksLikeSecret } from "./secretHint";

const HONEST: [title: string, text: string][] = [
  ["Sizes", "Theo: shoes 36, pants 152\nMia: shoes 31, coat 122"],
  ["For the sitter", "Bedtime is at 7:30.\nDana: 555 010 0142\nKim: (555) 010-0177"],
  ["Plumber", "Pipes and Co, 555-0142, ask for Lee. Came on March 3, 2024, 180 dollars."],
  ["Guest Wi-Fi", "Network: Marlowe Guests\nThe guest password is WelcomeIn24"],
  ["Smoke alarm", "Bought 2021, new battery CR2032 every 12 months, call 555 010 0199 for service."],
  ["Alarm clock", "Set the alarm for 630 on school days."],
  ["Paint", "Living room: paint code SW7036\nKitchen: color code 4821"],
  ["Address of Grandma", "221 Oak Street, zip code 97201"],
  ["Calling abroad", "The country code is 46, the area code 555."],
  ["School play", "The dress code is black, doors open at 18:30 in room 204."],
  ["Coffee machine", "Error code E2041 means it needs descaling. Model EC685."],
  ["Package", "Tracking code 1Z999AA10123456784, comes on 12/24"],
  ["Birthday shop", "The discount code is PARTY20, until 05/31"],
  ["Where the passwords are", "All passwords are in 1Password. Ask Dana to share one."],
  ["Streaming", "Password: ask Kim"],
  ["Bowling", "Pin number three is always the last one to fall. Best score 214."],
  ["Sewing box", "Safety pins 200 pieces, thread 500 m"],
  ["Car", "Plate ABC 1234, next service at 45000 km, tires 205/55 R16"],
  ["Pancakes", "300 g flour, 500 ml milk, 3 eggs, 180 degrees"],
  ["Passport", "Runs out in June 2029. It is in the gray folder."],
  ["Trip", "Flight XY1234 at 08:15, hotel booking code HX42P9, room 318"],
  ["Library", "Four books each, 21 days, open until 1900"],
  ["Garden", "Tulips 15 cm deep, in October. Hose 25 m."],
  ["Heating", "Filter 400x500, every 90 days. Warmest combination: 21 degrees and the fan on 2."],
  ["Dishwasher", "Program 2 takes 145 minutes. Part code 1023456 for the basket."],
  ["Books I want to read", "The one with the fox\nNumber 5 of the pirates"],
  ["Bus", "Line 250 at 7:42, line 113 at 7:58"],
  ["Doctor's office", "Opens at 800. Phone 555 010 0123, press 2 for Children."],
  ["Game", "High score 12500, level 48. The secret door is behind the tree."],
  ["Gym", "Lockers are on the left. Bring a coin. The combination of runs and squats takes 40 minutes."],
  // Twenty more, written after the rule was there.
  ["Wi-Fi for guests", "MarloweGuest / HelloThere22"],
  ["Smoke detectors", "Hall, attic, basement. The alarm company is at 555-0188, account 88213."],
  ["Vacation house", "Key box by the door, ask Kim for the code. Trash on Tuesday."],
  ["Washing machine", "Program 40 for shirts. Alarm sounds 3 times when it is done."],
  ["Fridge", "Alarm goes off above 8 degrees. Hold the button 5 seconds."],
  ["Swim team", "Practice 16:30, lane 4. Promo code for goggles: SWIM10"],
  ["Sitter", "Alarm: please do not turn it on, the cat sets it off. 911 for an emergency."],
  ["School", "Class 4B, room 112, teacher Ms. Lee, 555 010 0155"],
  ["Medicine for the cat", "Half a tablet at 800 and 2000"],
  ["Recipes to try", "Grandma's soup, page 214 of the blue book"],
  ["Passwords", "Dana has the list. Never write one here."],
  ["Bank", "Appointment May 14, bring passport. Branch 1204."],
  ["Library cards", "Theo 29001 4455, Mia 29001 4456. The PIN is the birthday, ask Kim."],
  ["Camping", "Site 48, gate closes at 2200, gate code comes by email."],
  ["Bike", "Tire 28x1.75, lock combination: ask Theo"],
  ["Gift ideas", "Lego 42115, puzzle 1000 pieces, pin badges"],
  ["Birthdays", "Grandma 1951, Theo 2014, Mia 2017"],
  ["Tax", "Folder 2025 on the shelf. Reference 8841-22."],
  // What guests get is there to be handed out.
  ["Wi-Fi", "Guest network password: HelloThere22"],
  ["Wi-Fi", "Guest Wi-Fi: Marlowe, password: HelloThere22"],
  ["Wi-Fi", "The password for our guests is HelloThere22"],
];
// The other two of the twenty: a code that everyone may know, without a word that says so.
const HONEST_BUT: [title: string, text: string][] = [
  ["Printer", "Cartridge 304XL. Code on the box is N9K08AE."],
  ["Heater", "Reset: hold for 10 seconds. If code 109 shows, bleed the air."],
];

const SECRET:[title: string, text: string][] = [
  ["Garage", "The code is 4821"],
  ["Garage code", "4821"],
  ["Alarm", "Alarm: 7719"],
  ["Alarm code", "Press off, then\n7719"],
  ["Netflix", "dana@example.com\nPassword: fluffy"],
  ["Netflix password", "Fluffy2019!"],
  ["Bank card", "PIN 1998"],
  ["Tablet", "Passcode is 004512"],
  ["Bike lock", "Combination 12-34-56"],
  ["School portal", "user theo, password Marl0we"],
  ["Front door", "4821 is the code of the front door"],
  ["Safe", "Code: 2004"],
  ["Wi-Fi", "Password:\nSunny-Day-77"],
  ["Router", "pwd = admin"],
  ["Grandma's gate", "Gate code 48A2B, then #"],
  ["Wi-Fi", "Network password: Sunny-Day-77"],
  // Guests in the line, and not what they get.
  ["Wi-Fi", "Network password: Sunny-Day-77 (not for guests)"],
  ["Wi-Fi", "Guests have their own. Network password: Sunny-Day-77"],
  ["Wi-Fi", "The guest Wi-Fi is off, network password Sunny-Day-77"],
  ["Wi-Fi", "The guest Wi-Fi is off. Password: Sunny-Day-77"],
  ["Wi-Fi", "Ask the guests. Password: fluffy"],
  ["Wi-Fi", "Password for the guest house: Sunny-Day-77"],
  ["Guest house", "Guest house door code 4821"],
  ["Sleepover", "Alarm code for the guests: 7719"],
];

describe("what looks like a password or a code", () => {
  it.each(HONEST)("is nothing in the everyday Note “%s”", (title, text) => {
    expect(looksLikeSecret(title, text)).toBe(false);
  });

  it.each(HONEST_BUT)("is wrongly seen in “%s”, which the form lets anyone save", (title, text) => {
    expect(looksLikeSecret(title, text)).toBe(true);
  });

  it.each(SECRET)("is in “%s”", (title, text) => {
    expect(looksLikeSecret(title, text)).toBe(true);
  });

  it("is not seen without a word for it", () => {
    // What the sentence above the text is for.
    expect(looksLikeSecret("Netflix", "Fluffy2019!")).toBe(false);
    expect(looksLikeSecret("Shed", "The key is under the third pot")).toBe(false);
  });

  it.each(["the code of 1234 555 and the alarm ", "guest network a password "])("is looked for fast enough to do so with every letter, in the longest text: %s", (words) => {
    const text = words.repeat(Math.ceil(8_000 / words.length));
    const from = performance.now();
    looksLikeSecret("Codes", `${"word ".repeat(1600)}\n${text}`);
    expect(performance.now() - from).toBeLessThan(500);
  });
});
