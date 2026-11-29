/**
 * Browser-safe slice of the engine (no exceljs, no node:zlib): the seating rule for the what-if view, and time formatting.
 * Client components should import from here, never from "@/lib/engine/api" (which pulls in the roster parser).
 */
export { allocate, comparePriority } from "./allocate";
export type { Party, Allocation } from "./allocate";
export { formatIst } from "./util";
