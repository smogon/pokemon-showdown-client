#!/usr/bin/env node

import gal from 'google-auth-library';

const CLIENT_ID = '912270888098-jjnre816lsuhc5clj3vbcn4o2q7p4qvk.apps.googleusercontent.com';

const token = process.argv[2];

const client = new gal.OAuth2Client(CLIENT_ID, '', '');
client.verifyIdToken({
	idToken: token,
	audience: CLIENT_ID,
}, (error, login) => {
	if (error) return console.log(error);
	console.log(JSON.stringify(login.getPayload()));
});
