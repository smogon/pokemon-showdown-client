/** @jsx preact.h */
import preact from '../../play.pokemonshowdown.com/js/lib/preact';
import { Net } from './net.ts';
import type { OAuth } from '../../api/src/oauth.ts';
import type { PasswordOrToken } from '../../api/src/user.ts';

type AuthorizationRequest = Awaited<ReturnType<typeof OAuth.getAuthorizationRequest>>;

interface LoginState {
	name: string;
	signedIn: string;
	method: 'password' | 'google' | 'guest' | null;
	message: string;
}

interface LoginProps extends LoginState {
	site: string;
	oauth?: AuthorizationRequest;
	origin: string | null;
	popupRequestId: string | null;
	googleClientId?: string;
}

interface GameChallenge {
	gameOrigin: string;
	challstr: string;
	serverid?: string;
}

interface LoginFormProps extends LoginProps {
	connection?: LoginPopupConnection;
	challenge?: GameChallenge;
	requestedName?: string;
}

class OAuthConsent extends preact.Component<{
	request: AuthorizationRequest, username: string, chooseAnother: () => void,
}, { busy: boolean, message: string }> {
	override state = { busy: false, message: '' };
	userid = LoginForm.toID(this.props.username);
	tokenKey = 'ps-' + this.props.request.clientId + '-' + this.userid + '-token';

	override componentDidMount() {
		let token = new URLSearchParams(location.search).get('token');
		try {
			token ||= localStorage.getItem(this.tokenKey);
		} catch {}
		if (token) {
			this.setState({ busy: true });
			this.returnToApp(token).catch(this.showError);
		}
	}

	showError = (error: Error) => {
		this.setState({
			busy: false,
			message: error.message || 'Could not contact the login server. Please try again.',
		});
	};

	returnToApp(token: string) {
		const { clientId, redirectUri, challenge } = this.props.request;
		return Net('/api/oauth/api/getassertion').get({ query: { client_id: clientId, challenge, token } }).then(assertion => {
			if (assertion.startsWith(']')) {
				const result = LoginForm.parseLoginResponse(assertion);
				if (result.actionerror) throw new Error(result.actionerror);
				if (result.success === false) {
					this.setState({ busy: false });
					return;
				}
			}
			if (!assertion.includes(';') || assertion.startsWith(';') || /[<>\r\n]/.test(assertion)) {
				throw new Error('The login server could not issue an assertion for this challenge.');
			}
			if (assertion.split(';')[0].split(',')[1] !== this.userid) {
				// A supplied token may belong to a different account. Ask for consent for this one.
				this.setState({ busy: false });
				return;
			}
			try {
				localStorage.setItem(this.tokenKey, token);
			} catch {}
			const callback = new URL(redirectUri);
			callback.searchParams.set('assertion', assertion);
			callback.searchParams.set('token', token);
			callback.searchParams.set('user', this.userid);
			location.replace(callback.href);
		});
	}

	authorize = () => {
		if (this.state.busy) return;
		this.setState({ busy: true, message: '' });
		const { clientId, redirectUri } = this.props.request;
		Net('/api/oauth/api/authorize').post({}, { client_id: clientId, redirect_uri: redirectUri, userid: this.userid }).then(text => {
			const result = LoginForm.parseLoginResponse(text);
			if (!result.success || result.user !== this.userid) throw new Error(result.actionerror || 'Could not authorize this app.');
			return this.returnToApp(result.success);
		}).catch(this.showError);
	};

	override render() {
		const { title, owner, redirectUri } = this.props.request;
		return <div>
			<p>
				<strong>{title}</strong> by {owner} wants to sign you in as <strong>{this.props.username}</strong>.
				You'd stay logged in for two weeks. They will get your username and no other private information.
			</p>
			<p>After authorizing, you’ll return to {redirectUri}</p>
			<p>
				<button type="button" class="button alt-notifying" disabled={this.state.busy} onClick={this.authorize}>
					<strong>Authorize</strong>
				</button> {}
				<button type="button" class="button" disabled={this.state.busy} onClick={this.props.chooseAnother}>
					Choose another username
				</button>
			</p>
			<p role="status" class="message-error">{this.state.message}</p>
		</div>;
	}
}

class LoginForm extends preact.Component<LoginFormProps, LoginState & { busy: boolean, switching: boolean }> {
	static mount() {
		const content = document.getElementById('login-content')!;
		const props: LoginProps = JSON.parse(content.dataset.props!);
		if (props.popupRequestId === null) {
			preact.render(<LoginForm {...props} />, content);
			return;
		}

		const connection = new LoginPopupConnection(props.origin, props.popupRequestId);
		connection.connect(props.name, (requestedName, challenge) => {
			preact.render(<LoginForm {...props} connection={connection} requestedName={requestedName} challenge={challenge} />, content);
		});
	}

	static toID(name: string) {
		return name.toLowerCase().replace(/[^a-z0-9]/g, '');
	}

	static parseLoginResponse(text: string) {
		return JSON.parse(text.startsWith(']') ? text.slice(1) : text);
	}

	override state = {
		name: this.props.name,
		signedIn: this.props.signedIn,
		method: this.props.method,
		message: this.props.message,
		busy: false,
		switching: false,
	};

	params(name: string) {
		const params: Record<string, string> = { name };
		if (this.props.origin) params.origin = this.props.origin;
		if (this.props.popupRequestId !== null) params.popup = this.props.popupRequestId;
		return params;
	}

	showSignedIn(signedIn: string, message = '') {
		if (!message && this.props.origin && this.props.popupRequestId === null) {
			location.replace(this.props.origin);
		} else {
			this.setState({ signedIn, switching: false, method: null, busy: false, message });
		}
	}

	submit(name: string, passwordOrToken?: PasswordOrToken) {
		if (this.state.busy) return;
		this.setState({ busy: true, message: passwordOrToken ? 'Logging in…' : 'Checking username…' });
		Net('/api/login').post({}, { name, ...this.props.challenge, ...passwordOrToken }).then(text => {
			const result = LoginForm.parseLoginResponse(text);
			if (result.actionerror) {
				if (result.curuser?.loggedin) return this.showSignedIn(result.curuser.username, result.actionerror);
				this.setState({ busy: false, message: result.actionerror });
			} else if (result.status === 'google-required' && !this.props.googleClientId) {
				this.setState({ busy: false, message: 'Google sign-in is unavailable right now.' });
			} else if (result.status === 'password-required' || result.status === 'google-required') {
				const method = result.status === 'password-required' ? 'password' : 'google';
				// If the session expired, clear signed-in state
				const signedIn = this.state.switching ? this.state.signedIn : '';
				this.setState({ name, method, signedIn, message: '', busy: false });
			} else if (result.status === 'signed-in' || result.status === 'guest') {
				const { username, loggedin } = result.curuser;
				if (this.props.popupRequestId) {
					if (!result.assertion || result.assertion.startsWith(';') || !result.assertion.includes(';') || /[<>\r\n]/.test(result.assertion)) {
						this.setState({ busy: false, message: 'Could not confirm this name. Please try again.' });
						return;
					}
					this.props.connection!.complete({ name: username, assertion: result.assertion, registered: loggedin });
				} else if (loggedin) {
					this.showSignedIn(username);
				} else {
					this.setState({ busy: false, message: 'This username is not registered.' });
				}
			} else {
				this.setState({ busy: false, message: 'Could not log in. Please try again.' });
			}
		}).catch(() => {
			this.setState({ busy: false, message: 'Could not reach the login server. Please try again.' });
		});
	}

	chooseAnotherName = () => {
		this.setState({ name: '', method: null, switching: !!this.state.signedIn, message: '' });
	};

	cancelSwitch = () => {
		this.setState({ name: '', method: null, switching: false, message: '' });
	};

	logOut = () => {
		if (this.state.busy) return;
		this.setState({ busy: true, message: 'Logging out…' });
		const userid = LoginForm.toID(this.state.signedIn);
		Net('/api/logout').post({}, { userid }).then(text => {
			const result = LoginForm.parseLoginResponse(text);
			if (result.actionsuccess) {
				this.setState({ name: '', signedIn: '', message: '', busy: false });
			} else {
				this.setState({ busy: false, message: result.actionerror || 'Could not log out. Reload the page and try again.' });
			}
		}).catch(() => {
			this.setState({ busy: false, message: 'Could not reach the login server. Please try again.' });
		});
	};

	onSubmit = (event: Event) => {
		event.preventDefault();
		const form = event.currentTarget as HTMLFormElement;
		const name = form.querySelector<HTMLInputElement>('[name=name]')!.value.trim();
		if (/[,|;]/.test(name)) {
			this.setState({ message: "Usernames can't contain a comma (,), vertical bar (|), or semicolon (;)." });
			return;
		}
		if (!/[a-z0-9]/i.test(name) || /[\r\n]/.test(name)) {
			this.setState({ message: 'Please enter a valid username.' });
			return;
		}
		if (this.state.method === 'google') return;
		const pass = form.querySelector<HTMLInputElement>('[name=pass]');
		this.submit(name, pass ? { password: pass.value } : undefined);
	};

	showGoogleButton() {
		const button = this.base!.querySelector<HTMLElement>('.google-login');
		if (!button) return;
		const name = this.state.name;
		const popup = this.props.popupRequestId !== null;
		const render = () => {
			if (!this.base?.contains(button)) return;
			const google = (window as any).google.accounts.id;
			google.initialize({
				client_id: this.props.googleClientId, ux_mode: popup ? 'redirect' : 'popup',
				login_uri: popup ? 'https://pokemonshowdown.com/api/login/google' : undefined,
				callback: (response: { credential: string }) => {
					if (this.base?.contains(button)) this.submit(name, { idToken: response.credential });
				},
			});
			google.renderButton(button, { type: 'standard', state: Net.encodeQuery(this.params(name)) });
		};
		if ((window as any).google?.accounts?.id) {
			render();
		} else {
			const script = document.createElement('script');
			script.src = 'https://accounts.google.com/gsi/client';
			script.onload = render;
			script.onerror = () => {
				if (this.base?.contains(button)) this.setState({ message: 'Could not load Google sign-in. Please try again.' });
			};
			document.head.appendChild(script);
		}
	}

	override componentDidMount() {
		if (this.state.method === 'google') this.showGoogleButton();
	}

	override componentDidUpdate(previousProps: LoginProps, previous: LoginState) {
		if (this.state.method === previous.method) return;
		if (this.state.method === 'google') this.showGoogleButton();
		if (this.state.method === 'password') this.base?.querySelector<HTMLInputElement>('[name=pass]')?.focus();
	}

	override render() {
		const { site } = this.props;
		const { switching, signedIn } = this.state;
		return <div>
			<h1>{switching ? 'Switch account' : 'Log in'}{site && ' to continue to ' + site}</h1>
			{switching && <p>(You’re currently logged in as <strong>{signedIn}</strong>)</p>}
			{this.renderContent()}
		</div>;
	}

	renderContent() {
		const { name, method, signedIn, busy, message, switching } = this.state;
		const { popupRequestId } = this.props;
		const fixedName = popupRequestId && this.props.requestedName;
		const switchAccount = <button type="button" class="button" disabled={busy} onClick={this.chooseAnotherName}>
			{switching ? 'Choose another username' : 'Switch account'}
		</button>;
		const chooseAnother = !fixedName && <p>{switchAccount}</p>;
		if (signedIn && !switching && !message && this.props.oauth) {
			return <OAuthConsent request={this.props.oauth} username={signedIn} chooseAnother={this.chooseAnotherName} />;
		}
		if ((signedIn && !switching) || method === 'guest') {
			if (popupRequestId === null) return <div>
				<p>You’re logged in as <strong>{signedIn}</strong>.</p>
				<p>
					{switchAccount} {}
					<button type="button" class="button" disabled={busy} onClick={this.logOut}>Log out</button>
				</p>
				<p role="status" class={busy ? undefined : 'message-error'}>{message}</p>
			</div>;
			return <div>
				<button type="button" class="button alt-notifying" disabled={busy} onClick={() => popupRequestId ? this.submit(signedIn || name) : this.props.connection!.complete()}>
					Continue as {signedIn || name}
				</button>
				{popupRequestId && chooseAnother}
				<p role="status" class="message-error">{message}</p>
			</div>;
		}
		const showSubmit = method !== 'google' && (method || !fixedName);
		return <form method="post" action="/api/login" onSubmit={this.onSubmit}>
			<p><label class="label">Username:<br />
				<input class="textbox" name="name" value={name} disabled={busy || !!method || !!fixedName}
					onInput={event => this.setState({ name: (event.currentTarget as HTMLInputElement).value })}
					autocomplete="username" required />
			</label></p>
			{method === 'password' && <p><label class="label">Password:<br />
				<input class="textbox" type="password" name="pass" autocomplete="current-password" required />
			</label></p>}
			{method === 'google' && <div class="google-login" />}
			{(showSubmit || switching) && <p>
				{showSubmit && <button class="button alt-notifying" disabled={busy} type="submit">
					<strong>{method ? 'Log in' : 'Continue'}</strong>
				</button>} {}
				{switching && <button type="button" class="button" disabled={busy} onClick={this.cancelSwitch}>Cancel</button>}
			</p>}
			{method && chooseAnother}
			<p role="status" class={busy ? undefined : 'message-error'}>{message}</p>
		</form>;
	}
}

/**
 * Handles communication between the login popup and the opener game tab that
 * opened the login popup, in *.psim.us or localhost:8080/testclient
 * @see import('../../play.pokemonshowdown.com/src/login-popup.ts').PSLoginPopup
 */
export class LoginPopupConnection {
	readonly status = document.getElementById('popup-status')!;
	readonly key = 'ps-game-login';
	constructor(readonly origin: string | null, readonly popupRequestId: string) {}

	connect(name: string, ready: (requestedName: string, challenge?: GameChallenge) => void) {
		const { origin, popupRequestId } = this;
		if (!popupRequestId) {
			ready(name);
			return;
		}
		// sessionStorage survives the trip to Google even if window.opener doesn't.
		const saved = JSON.parse(sessionStorage.getItem(this.key) || 'null');
		if (saved && saved.origin === origin && saved.popupRequestId === popupRequestId && saved.expires > Date.now()) {
			this.status.textContent = '';
			ready(saved.name, { gameOrigin: origin!, challstr: saved.challstr, serverid: saved.serverid });
			return;
		}
		if (!window.opener) {
			this.status.className = 'broadcast-red';
			this.status.textContent = 'Please start login again from the game.';
			return;
		}
		const receive = (event: MessageEvent) => {
			if (event.source !== window.opener || event.origin !== origin ||
				event.data?.popupRequestId !== popupRequestId || typeof event.data.challstr !== 'string' || !event.data.challstr) return;
			window.removeEventListener('message', receive);
			clearTimeout(timeout);
			const { challstr } = event.data;
			const serverid = typeof event.data.serverid === 'string' ? event.data.serverid : undefined;
			sessionStorage.setItem(this.key, JSON.stringify({
				origin, popupRequestId, name, challstr, serverid, expires: Date.now() + 600000,
			}));
			this.status.textContent = '';
			ready(name, { gameOrigin: event.origin, challstr, serverid });
		};
		const timeout = setTimeout(() => {
			window.removeEventListener('message', receive);
			this.status.className = 'broadcast-red';
			this.status.textContent = 'Could not connect to the game. Please close this window and try again.';
		}, 10000);
		window.addEventListener('message', receive);
		window.opener.postMessage('ps-login-ready', origin!);
	}

	complete(login?: { name: string, assertion: string, registered: boolean }) {
		const { origin, popupRequestId } = this;
		if (popupRequestId) sessionStorage.removeItem(this.key);
		const result = { type: 'ps-login-complete', popupRequestId, ...login };
		if (window.opener && !window.opener.closed) {
			window.opener.postMessage(result, origin || location.origin);
		} else if (origin) {
			// Google may have disconnected window.opener. Deliver on the caller's origin instead.
			const fragment = new URLSearchParams();
			if (popupRequestId && login) {
				fragment.set('popup', popupRequestId);
				fragment.set('name', login.name);
				fragment.set('assertion', login.assertion);
				fragment.set('registered', login.registered ? '1' : '0');
			}
			location.replace(origin + '/login-return.html#' + fragment);
			return;
		} else if (window.BroadcastChannel) {
			const channel = new BroadcastChannel('ps-login');
			channel.postMessage(result);
			channel.close();
		}
		this.status.textContent = 'Login complete. You can close this window.';
		window.close();
	}
}

LoginForm.mount();
