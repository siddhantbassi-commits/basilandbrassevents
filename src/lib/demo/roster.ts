/** The sample show's roster: 40 invented guests on the reserved example.com domain, so nothing can ever reach a real inbox. */

export const DEMO_EVENT = {
  event_id: "EV-DEMO",
  event_name: "Sample Show: Annual Client Dinner",
  venue_capacity: 36,
  host_email: "host@example.com",
  reminder_gap_minutes: 15,
  rsvp_window_minutes: 45,
} as const;

/** One real second is one virtual minute, so the 45-minute window plays in about 45 seconds. */
export const DEMO_CLOCK_SPEED = 60;

export interface DemoGuest { guest_id: string; name: string; email: string; vip: "Yes" | "No" }

const NAMES: string[] = [
  "Neha Joshi", "Imran Qureshi", "Arjun Kulkarni", "Kavita Rao", "Rohan Mehta", "Sunita Deshmukh", "Aditya Bhosale", "Farah Khan",
  "Vikram Patil", "Meera Iyer", "Sanjay Gokhale", "Pooja Nair", "Ankit Sharma", "Divya Menon", "Harsh Vora", "Tanvi Apte",
  "Rajesh Pawar", "Lakshmi Reddy", "Nikhil Joshi", "Shreya Bapat", "Manish Agarwal", "Anjali Kale", "Dev Malhotra", "Ritu Chavan",
  "Sameer Shaikh", "Isha Gupta", "Kunal Jadhav", "Padma Subramanian", "Gaurav Dixit", "Nandini Phadke", "Yash Thakkar", "Zoya Ansari",
  "Omkar Salvi", "Tara Fernandes", "Prakash Naik", "Swati Kelkar", "Faisal Merchant", "Bhavna Shah", "Aman Chopra", "Rekha Tendulkar",
];

/** VIPs: G001, G006, G011, G017 (stays silent on purpose), G024. */
const VIPS = new Set(["G001", "G006", "G011", "G017", "G024"]);

export function demoGuests(): DemoGuest[] {
  return NAMES.map((name, i) => {
    const id = `G${String(i + 1).padStart(3, "0")}`;
    const email = `${name.toLowerCase().replace(/[^a-z ]/g, "").replace(/ +/g, ".")}@example.com`;
    return { guest_id: id, name, email, vip: VIPS.has(id) ? "Yes" : "No" };
  });
}
