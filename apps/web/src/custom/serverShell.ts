/** Fork-only: run a shell command on the local T3 server and read host files, quietly. */
import { WS_METHODS } from "@t3tools/contracts/rpc";
import { createEnvironmentRpcCommand, runAtomCommand } from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "../connection/runtime";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { localEnvironmentIdAtom } from "../state/primaryEnvironment";
import { terminalEnvironment } from "../state/terminal";

const THREAD_ID = "custom-fork";
const quiet = { reportFailure: false, reportDefect: false } as const;

const readFileCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  label: "custom:read-host-file",
  tag: WS_METHODS.projectsReadFile,
});

export const localEnvironmentId = () => appAtomRegistry.get(localEnvironmentIdAtom);

/** Contents of a host file such as `~/.t3/x.json`, or null when missing or unreadable. */
export async function readHostFile(path: string): Promise<string | null> {
  const environmentId = localEnvironmentId();
  if (!environmentId) return null;
  const result = await runAtomCommand(
    appAtomRegistry,
    readFileCommand,
    { environmentId, input: { cwd: "/", relativePath: path, allowMissing: true } } as never,
    quiet,
  );
  if (result._tag !== "Success") return null;
  const value = result.value as { contents: string; exists?: boolean };
  return value.exists === false ? null : value.contents;
}

/**
 * Runs `command` in a short-lived terminal of the local server, so it gets T3 Code's own
 * permissions. Returns a function that closes the terminal. A leading space and no HISTFILE
 * keep the user's shell history clean.
 */
export async function runInServerShell(
  name: string,
  command: string,
): Promise<(() => Promise<void>) | null> {
  const environmentId = localEnvironmentId();
  if (!environmentId) return null;
  const session = { threadId: THREAD_ID, terminalId: `${name}-${Date.now()}` };
  const opened = await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.open,
    { environmentId, input: { ...session, cwd: "/", cols: 200, rows: 4 } } as never,
    quiet,
  );
  if (opened._tag !== "Success") return null;
  await runAtomCommand(
    appAtomRegistry,
    terminalEnvironment.write,
    { environmentId, input: { ...session, data: ` unset HISTFILE; ${command}; exit\r` } } as never,
    quiet,
  );
  return async () => {
    await runAtomCommand(
      appAtomRegistry,
      terminalEnvironment.close,
      { environmentId, input: session } as never,
      quiet,
    );
  };
}
