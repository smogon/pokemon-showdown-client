import { createRequire } from 'node:module';
import type { APIContext } from 'astro';
import { teams } from '../../api/src/tables.ts';
import { toID } from '../../api/src/utils.ts';

const require = createRequire(import.meta.filename);

export const TeamsDB = {
	async get(loc: string | undefined, astro?: APIContext) {
		const [, id, password] = /^(\d+)(?:-([a-z0-9]+))?$/i.exec(loc ?? '') || [];
		const team = id && await teams.get(id, ['team', 'private', 'ownerid', 'format', 'title', 'views']);
		if (!team || (team.private && team.private !== password)) return null;

		if (astro?.request.method === 'GET' && toID(astro.cookies.get('showdown_username')?.value) !== team.ownerid) {
			await teams.query()`UPDATE teams SET views = views + 1 WHERE teamid = ${id}`;
			team.views++;
		}
		return team;
	},

	export(packedTeam: string): string {
		const { Teams } = require('../../caches/pokemon-showdown/dist/sim/teams.js');
		const sets = Teams.unpack(packedTeam);
		return sets ? Teams.export(sets) : packedTeam;
	},
};
