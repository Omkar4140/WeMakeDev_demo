import * as path from 'path';

export function toolPath(envName: string): string {
    if (process.env[envName]) {
        return process.env[envName];
    }
    throw new Error(`Environment variable ${envName} is not set`);
}

export function npmCli(): string {
    const npmExecPath = process.env.npm_execpath;
    if (npmExecPath) {
        return npmExecPath;
    }
    return path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
}