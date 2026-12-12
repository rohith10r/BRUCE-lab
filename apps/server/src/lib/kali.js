// Run commands in the "Kali" environment.
//  - Windows: inside WSL (kali-linux distro)
//  - Linux / macOS / Docker: directly in bash on the same machine
import os from "os";

export const isWin = os.platform() === "win32";

// -> [command, args] for running an argv array in Kali
export function kaliArgv(args) {
  return isWin ? ["wsl.exe", ["-d", "kali-linux", "--", ...args]] : [args[0], args.slice(1)];
}

// -> [command, args] for running a shell script string in Kali
export function kaliShell(script) {
  return kaliArgv(["bash", "-lc", script]);
}
