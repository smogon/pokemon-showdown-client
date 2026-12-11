interface LoginPopupOptions {
	name?: string;
	serverid: string;
	getChallenge: () => string;
	success: (assertion: string, name: string, registered: boolean) => void;
}

/**
 * Communicates with //pokemonshowdown.com/login
 * @see import('../../pokemonshowdown.com/js/login.tsx').LoginPopupConnection
 */
export class PSLoginPopup {
	static readonly origin = 'https://pokemonshowdown.com';
	static active?: PSLoginPopup;

	static needed() {
		return location.hostname.endsWith('.psim.us') && location.origin !== 'https://smogtours.psim.us';
	}

	static open(options: LoginPopupOptions) {
		this.active?.stop();
		if (!window.BroadcastChannel || !window.crypto?.getRandomValues) {
			alert('This browser cannot receive a popup login. Please try another browser.');
			return;
		}
		const popupRequestId = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
		const challstr = options.getChallenge();
		const query = new URLSearchParams({ origin: location.origin, popup: popupRequestId });
		if (options.name) query.set('name', options.name);
		const popup = window.open(this.origin + '/login?' + query.toString(), '_blank', 'popup,width=460,height=620');
		if (!popup) {
			alert('Please allow popups to log in.');
			return;
		}

		this.active = new PSLoginPopup(options, popup, popupRequestId, challstr);
	}

	readonly options: LoginPopupOptions;
	readonly popup: Window;
	readonly popupRequestId: string;
	readonly challstr: string;
	readonly channel: BroadcastChannel;
	readonly timer: number;

	private constructor(options: LoginPopupOptions, popup: Window, popupRequestId: string, challstr: string) {
		this.options = options;
		this.popup = popup;
		this.popupRequestId = popupRequestId;
		this.challstr = challstr;
		this.channel = new BroadcastChannel('ps-login-' + popupRequestId);
		this.channel.onmessage = event => {
			this.channel.postMessage('received');
			this.receive(event.data);
		};
		window.addEventListener('message', this.fromPopup);
		this.timer = window.setTimeout(() => this.stop(), 10 * 60 * 1000);
	}

	fromPopup = (event: MessageEvent) => {
		if (event.origin !== PSLoginPopup.origin || event.source !== this.popup) return;
		if (event.data === 'ps-login-ready') {
			this.popup.postMessage({
				popupRequestId: this.popupRequestId, challstr: this.challstr, serverid: this.options.serverid?.split(':')[0],
			}, PSLoginPopup.origin);
		} else if (event.data?.type === 'ps-login-complete' && event.data.popupRequestId === this.popupRequestId) {
			this.receive(event.data);
		}
	};

	receive(result: { name?: string, assertion?: string, registered?: boolean } | null) {
		const assertion = result?.assertion;
		// Named callers also work with a cached popup that returns only an assertion.
		const username = this.options.name || result?.name;
		if (typeof username !== 'string' || !username || /[|,;\r\n]/.test(username)) return;
		if (!this.options.name && typeof result?.registered !== 'boolean') return;
		if (typeof assertion !== 'string' || !assertion || /[\r\n]/.test(assertion)) return;
		this.stop();
		if (this.options.getChallenge() !== this.challstr) {
			alert('The game reconnected during login. Please log in again.');
			return;
		}
		this.options.success(assertion, username, result?.registered ?? true);
	}

	stop() {
		clearTimeout(this.timer);
		window.removeEventListener('message', this.fromPopup);
		this.channel.close();
		if (PSLoginPopup.active === this) PSLoginPopup.active = undefined;
	}
}
