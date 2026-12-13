const { spawn } = require("child_process");

const server = spawn("npm", ["run", "dev:server"], { stdio: "inherit", shell: true });
const web = spawn("npm", ["run", "dev:web"], { stdio: "inherit", shell: true });

const cleanup = () => {
  server.kill();
  web.kill();
  process.exit(0);
};

process.on("SIGINT", cleanup);
process.on("SIGTERM", cleanup);