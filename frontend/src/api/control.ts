/** Sends a command to the server, signed by the user's face or finger when it needs to be. */

import type {
  Access,
  Answer,
  Budgets,
  Challenge,
  Check,
  Offer,
  Order,
  Preferences,
  Proof,
  Settings,
} from "./types";

/** A budget goes through the compute server, which can be slow. */
const TIMEOUT = 45;

export interface Commands {
  "job.cancel": { campaign: string; jobs: string[] };
  "job.retry": { campaign: string; job: string; minutes: number };
  /** `old`: what the form showed when it was opened, or null for a new budget. */
  "budget.save": { settings: Settings; old: Settings | null };
  "budget.delete": { name: string };
  "mistral.start": { project: string; role: string; task: string; cents: number; minutes: number };
  "mistral.stop": { task: string };
  "mistral.pause": Record<string, never>;
  "mistral.resume": Record<string, never>;
  "service.start": { name: string };
  "backup.start": Record<string, never>;
  "server.restart": Record<string, never>;
  "passkey.add": { id: string; key: string };
  "passkey.remove": { id: string };
  /** `device`: what the page says of itself, for the list of the settings. */
  "terminal.unlock": { device: string };
  "access.lock": Record<string, never>;
  "settings.save": { settings: Preferences; old: Preferences };
}

/** What the forms need before a command leaves: nothing changes. */
interface Questions {
  budgets: [args: Record<string, never>, answer: Budgets];
  /** `isTried`: also with the compute server, which can take a few seconds. */
  "budget.check": [args: { settings: Settings; isTried: boolean }, answer: Check];
  "mistral.offer": [args: Record<string, never>, answer: Offer];
  challenge: [args: Record<string, never>, answer: Challenge];
  access: [args: Record<string, never>, answer: Access];
}

/** Its message is a sentence for the user. */
export class Refused extends Error {}

export const reason = (problem: unknown) =>
  problem instanceof Error ? problem.message : "The VPS had a problem.";

/** `isQuestion`: it changes nothing, and can be asked again. */
async function send(order: Order, isQuestion = false): Promise<unknown> {
  let answer: Answer;
  try {
    const response = await fetch("/api/control", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(order),
      signal: AbortSignal.timeout(TIMEOUT * 1000),
    });
    if (response.status === 403) throw new Refused("This device is not allowed.");
    if (!response.ok) throw new Refused("The VPS had a problem.");
    answer = (await response.json()) as Answer;
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused(
      `The VPS does not answer${isQuestion ? " for now." : ". Look at the page before you try again."}`,
    );
  }
  if (!answer.ok) throw new Refused(answer.error ?? "Refused.");
  return answer.data;
}

export const ask = <Name extends keyof Questions>(name: Name, args: Questions[Name][0]) =>
  send({ command: JSON.stringify({ name, args }), proof: null }, true) as Promise<Questions[Name][1]>;

/** `challenge`: the command must be signed. Called from a press of a button, or the browser refuses. */
export async function run<Name extends keyof Commands>(
  name: Name,
  args: Commands[Name],
  challenge: Challenge | null = null,
): Promise<unknown> {
  const command = JSON.stringify({ name, args });
  return send({ command, proof: challenge && (await sign(command, challenge)) });
}

const encoder = new TextEncoder();

/** The signature is only worth something for this exact text, once. */
async function sign(command: string, { number, passkeys }: Challenge): Promise<Proof> {
  const challenge = await crypto.subtle.digest("SHA-256", encoder.encode(number + command));
  let found: Credential | null;
  try {
    found = await navigator.credentials.get({
      publicKey: {
        challenge,
        userVerification: "required",
        allowCredentials: passkeys.map((id) => ({ type: "public-key", id: bytes(id) })),
        timeout: 60_000,
      },
    });
  } catch {
    throw new Refused(`${faceId()} did not confirm. Nothing was sent.`);
  }
  const { id, response } = found as PublicKeyCredential;
  const signed = response as AuthenticatorAssertionResponse;
  return {
    id,
    client: text(signed.clientDataJSON),
    authenticator: text(signed.authenticatorData),
    signature: text(signed.signature),
  };
}

/** Makes a passkey on this device. The server only accepts it with the code, typed in a terminal. */
export async function addPasskey({ number }: Challenge): Promise<string> {
  let made: Credential | null;
  try {
    made = await navigator.credentials.create({
      publicKey: {
        challenge: encoder.encode(number),
        rp: { name: "VPS" },
        user: { id: encoder.encode("owner"), name: "VPS", displayName: "VPS" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        authenticatorSelection: { residentKey: "required", userVerification: "required" },
        timeout: 60_000,
      },
    });
  } catch {
    throw new Refused("No passkey was made.");
  }
  const { id, response } = made as PublicKeyCredential;
  const key = (response as AuthenticatorAttestationResponse).getPublicKey();
  if (!key) throw new Refused("This device cannot make the kind of passkey that is needed.");
  return (await run("passkey.add", { id, key: text(key) })) as string;
}

export const faceId = () => (/iPhone/.test(navigator.userAgent) ? "Face ID" : "Touch ID");

const text = (data: ArrayBuffer) =>
  btoa(String.fromCharCode(...new Uint8Array(data)))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");

const bytes = (id: string) =>
  Uint8Array.from(atob(id.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));
