import {Sequelize} from 'sequelize';
import {HostingRegistry} from '../app/modules/staticSiteGenerator/hostingRegistry.js';

async function main() {
    const [command, target, ...args] = process.argv.slice(2);
    const {DATABASE_HOST: host, DATABASE_PORT: port, DATABASE_USER: user,
        DATABASE_PASSWORD: password, DATABASE_NAME: database} = process.env;
    if (!host || !user || !database || !target) {
        throw Error('missing_configuration');
    }
    const db = new Sequelize(database, user, password, {host, port: Number(port || 5432), dialect: 'postgres',
        logging: false, dialectOptions: {connectionTimeoutMillis: 5000, statement_timeout: 10000}});
    const registry = new HostingRegistry(db);
    try {
        if (command === 'request' && args.length === 1) {
            return await registry.request(target, Number(args[0]));
        }
        if (command === 'verify' && args.length === 4) {
            return await registry.verify(target, {fresh: args[1] === '--fresh-history',
                cloudflare: args[2] === '--cloudflare-tls', closedOrigin: args[3] === '--closed-origin'}, new Date(args[0]));
        }
        if (command === 'status' && !args.length) {
            return await registry.status(target);
        }
        if (['renew', 'suspend', 'revoke'].includes(command) && !args.length) {
            return await registry.transition(target, command as 'renew' | 'suspend' | 'revoke');
        }
        if ((command === 'grant' || command === 'rotate') && args.length === 4) {
            return await registry.issue({site: target, owner: Number(args[0]), publisher: args[1]},
                args[2].split(',') as ('read' | 'stage' | 'activate')[], new Date(args[3]), command === 'rotate');
        }
        if (command === 'revoke-grant' && args.length === 1) {
            return await registry.revokeGrant(target, args[0]);
        }
        throw Error('invalid_command');
    } finally {
        await db.close();
    }
}

main().then(result => console.log(JSON.stringify(result))).catch(error => {
    // Never print driver errors, query parameters, challenge values or credentials.
    console.error(/^[a-z_]+$/.test(error.message) ? error.message : 'hosting_command_failed');
    process.exitCode = 1;
});
