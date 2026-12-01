// Where the API lives. Local testing uses wrangler dev; the real site uses the Cloudflare Worker.
const local = ["localhost", "127.0.0.1"].includes(location.hostname);
export const API = local ? "http://127.0.0.1:8787" : "https://family-wishlist-api.jjuhric.workers.dev";

export const PEOPLE = [
  { name: "Jeff", nick: null, color: "#1f4d3a" },
  { name: "Nicole", nick: null, color: "#a1342b" },
  { name: "Jeffery", nick: null, color: "#2d5b86" },
  { name: "Faith", nick: "Monkey", color: "#8a4f9e" },
];
