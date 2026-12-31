/** A new terminal: alone, or in a session of tmux that stays when everything else stops. */

import { useState } from "preact/hooks";
import type { SessionShown } from "../api/types";
import { openWindow } from "../app/control";
import { Choice } from "../ui/blocks";
import { Field, Pick, Text } from "../windows/fields";
import { Sender, Title } from "../windows/Window";
import { connect, desk, start } from "./desk";

const KINDS = [
  { id: "no", name: "Plain" },
  { id: "new", name: "New tmux" },
  { id: "open", name: "Open tmux" },
] as const;
type Kind = (typeof KINDS)[number]["id"];

const SAYS: Record<Kind, string> = {
  no: "A shell of its own. It goes on when you close the page.",
  new: "A session with a name. Any other terminal, also over SSH, can join it.",
  open: "Joins a session that already runs, with all its windows.",
};

export const newTerminal = (folder: string, kind: Kind = "no") => {
  openWindow({ kind: "form", form: () => <NewTerminal kind={kind} folder={folder} /> });
};

const nameIn = ({ name, account }: SessionShown) =>
  desk.accounts.length > 1 && account !== desk.accounts[0] ? `${name} (${account})` : name;

function NewTerminal(props: { kind: Kind; folder: string }) {
  const { sessions, accounts } = desk;
  const [kind, setKind] = useState(props.kind);
  const [name, setName] = useState("");
  const [folder, setFolder] = useState(props.folder || "~");
  const [account, setAccount] = useState(accounts[0] ?? "");
  const [session, setSession] = useState(sessions[0]?.id ?? "");
  const isTaken = sessions.some((known) => known.name === name.trim() && known.account === account);
  const wrongName = isTaken
    ? "This session already runs."
    : /[.:#]/.test(name)
      ? "Without a dot, a colon or a #."
      : undefined;
  const wrongFolder = /^(~|~?\/.*)$/.test(folder) ? undefined : "It starts with / or ~.";
  const isBlocked =
    kind === "open" ? !session : !!wrongFolder || (kind === "new" && (!name.trim() || !!wrongName));
  const send = async () => {
    const known = sessions.find(({ id }) => id === session);
    if (kind === "open" && known) await connect(known);
    else await start({ tmux: kind, name: name.trim(), folder, account });
  };
  return (
    <Sender button={kind === "open" ? "Connect" : "Open"} isBlocked={isBlocked} send={send} done="">
      <Title>New terminal</Title>
      <div class="kinds">
        <Choice
          name="Kind"
          options={KINDS.filter(({ id }) => id !== "open" || sessions.length > 0)}
          value={kind}
          onChange={setKind}
        />
      </div>
      <p>{SAYS[kind]}</p>
      <div class="fields">
        {kind === "new" && (
          <Field name="Name" wide error={wrongName}>
            <Text value={name} onChange={setName} />
          </Field>
        )}
        {kind === "open" ? (
          <Field name="Session" wide>
            <Pick
              value={session}
              options={sessions.map((known) => ({ id: known.id, name: nameIn(known) }))}
              onChange={setSession}
            />
          </Field>
        ) : (
          <Field name="Folder" wide={accounts.length < 2} error={wrongFolder}>
            <Text value={folder} onChange={setFolder} isCode />
          </Field>
        )}
        {kind !== "open" && accounts.length > 1 && (
          <Field name="Account">
            <Pick
              value={account}
              options={accounts.map((id) => ({ id, name: id }))}
              onChange={setAccount}
            />
          </Field>
        )}
      </div>
    </Sender>
  );
}
