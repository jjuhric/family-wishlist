// Stores offered in the dropdown, and how to spot them from a pasted link.
export const STORES = [
  ["Amazon", ["amazon.", "amzn.", "a.co"]],
  ["Target", ["target.com"]],
  ["Walmart", ["walmart.com"]],
  ["Best Buy", ["bestbuy.com"]],
  ["Kohl's", ["kohls.com"]],
  ["Etsy", ["etsy.com"]],
  ["eBay", ["ebay.com"]],
  ["Costco", ["costco.com"]],
  ["Sam's Club", ["samsclub.com"]],
  ["Home Depot", ["homedepot.com"]],
  ["Lowe's", ["lowes.com"]],
  ["Barnes & Noble", ["barnesandnoble.com"]],
  ["GameStop", ["gamestop.com"]],
  ["Apple", ["apple.com"]],
  ["Nike", ["nike.com"]],
  ["Adidas", ["adidas.com"]],
  ["Old Navy", ["oldnavy.gap.com", "oldnavy.com"]],
  ["Gap", ["gap.com"]],
  ["American Eagle", ["ae.com"]],
  ["Macy's", ["macys.com"]],
  ["Nordstrom", ["nordstrom.com"]],
  ["JCPenney", ["jcpenney.com"]],
  ["Dick's Sporting Goods", ["dickssportinggoods.com"]],
  ["Academy Sports", ["academy.com"]],
  ["Bass Pro Shops", ["basspro.com"]],
  ["Cabela's", ["cabelas.com"]],
  ["Boot Barn", ["bootbarn.com"]],
  ["Tractor Supply", ["tractorsupply.com"]],
  ["Bath & Body Works", ["bathandbodyworks.com"]],
  ["Ulta Beauty", ["ulta.com"]],
  ["Sephora", ["sephora.com"]],
  ["LEGO", ["lego.com"]],
  ["Michaels", ["michaels.com"]],
  ["Hobby Lobby", ["hobbylobby.com"]],
  ["Wayfair", ["wayfair.com"]],
  ["IKEA", ["ikea.com"]],
  ["Bed Bath & Beyond", ["bedbathandbeyond.com"]],
  ["Kroger", ["kroger.com"]],
  ["Meijer", ["meijer.com"]],
  ["Steam", ["steampowered.com"]],
  ["Nintendo", ["nintendo.com"]],
  ["PlayStation", ["playstation.com"]],
  ["Xbox", ["xbox.com"]],
];

export const STORE_NAMES = STORES.map(([name]) => name);

export function storeFromUrl(url) {
  let host;
  try {
    host = new URL(url).hostname.toLowerCase().replace(/^www\./, "");
  } catch {
    return null;
  }
  for (const [name, hints] of STORES) {
    const hit = (h) =>
      h.endsWith(".") ? host.startsWith(h) || host.includes("." + h) : host === h || host.endsWith("." + h);
    if (hints.some(hit)) return name;
  }
  // Unknown store: use the site name, e.g. "shop.example.com" -> "Example"
  const parts = host.split(".");
  const base = parts.length >= 2 ? parts[parts.length - 2] : parts[0];
  return base ? base.charAt(0).toUpperCase() + base.slice(1) : null;
}
