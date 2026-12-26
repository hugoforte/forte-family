import { normalizeEmail } from "./email";
import { sha256Hex } from "./sha256";

// What stands for the address of an Event's guest: the same for the same address,
// and no address. A Connector gives these, so that the core can find the Members
// among the guests and never has the address of anyone else.
export const guestMark = async (address: string): Promise<string> => await sha256Hex(normalizeEmail(address));
