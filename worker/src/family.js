// The four people who use the site. Names here must match the users table.
export const FAMILY = {
  Jeff: { age: 44, about: "dad" },
  Nicole: { age: 40, about: "mom" },
  Jeffery: { age: 18, about: "son (Jeffery III, goes by Jeffery)" },
  Faith: { age: 15, about: 'daughter, nickname "Monkey"' },
};

export const ADMIN = "Jeff";

// Weekly nudge questions, shown one per person per week (no AI cost until they answer).
export const NUDGES = [
  "What's a hobby you could spend a whole day on?",
  "Who's your favorite character from a show, movie, book or game?",
  "What's something you use every day that you'd love a nicer version of?",
  "Is there a sports team, band or artist you're a big fan of?",
  "What would your perfect free Saturday look like?",
  "Is there something you've wanted to learn or try this year?",
  "What colors or styles are you into right now?",
  "What's something you wore out, broke or lost this year that you'd like to replace?",
  "What's a place you'd love to visit someday?",
  "What's a treat or snack you can never get enough of?",
];
export const NUDGE_DAYS = 7;
