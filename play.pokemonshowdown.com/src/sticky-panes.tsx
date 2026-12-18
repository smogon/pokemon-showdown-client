/**
 * Sticky Panes
 *
 * This is the system behind the left/right panes with shared scrollbars
 * in the desktop layouts for Teams and Replays.
 *
 * The idea is that if you scroll up or down, you scroll both panes, but
 * if one pane runs out of content first, it sticks to the top/bottom of
 * the screen. Not achievable in CSS, so we do it in Preact.
 *
 * Not actually used in the sim; it's here mostly because of how the
 * build system works.
 *
 * @author Zarel
 */

/** @jsx preact.h */
import preact from '../js/lib/preact';

export class PSSubscription {
	observable: PSModel;
	listener: () => void;
	constructor(observable: PSModel, listener: () => void) {
		this.observable = observable;
		this.listener = listener;
	}
	unsubscribe() {
		const index = this.observable.subscriptions.indexOf(this);
		if (index >= 0) this.observable.subscriptions.splice(index, 1);
	}
}

/** Simplified version of client-core's PSModel for Teams and Replays. */
export class PSModel {
	subscriptions = [] as PSSubscription[];
	subscribe(listener: () => void) {
		const subscription = new PSSubscription(this, listener);
		this.subscriptions.push(subscription);
		return subscription;
	}
	subscribeAndRun(listener: () => void) {
		const subscription = this.subscribe(listener);
		subscription.listener();
		return subscription;
	}
	update() {
		for (const subscription of this.subscriptions) {
			subscription.listener();
		}
	}
}

export type PaneRoute = { left: string, right?: undefined } | { left?: undefined, right: string };

export abstract class StickyPaneRouter extends PSModel {
	main = document.getElementById('main')!;
	width = this.main.clientWidth;
	abstract readonly gap: number;
	leftLoc: string | null = null;
	rightLoc: string | null = null;
	openedPanes: boolean[] = [];
	listScroll = 0;
	pendingScroll: number | null = null;
	hashRoutes = false;

	/** who is handling this route? */
	abstract route(url: URL): PaneRoute | null;
	/** minimum widths for each pane, before showing left and right panes */
	abstract splitMinWidths(): [number, number];
	canSplit() {
		const [left, right] = this.splitMinWidths();
		return this.width >= left + this.gap + right;
	}
	isSplit() {
		return this.leftLoc !== null && this.rightLoc !== null && this.canSplit();
	}

	showingLeft() {
		return this.leftLoc !== null && (this.rightLoc === null || this.canSplit());
	}
	showingRight() {
		return this.rightLoc !== null;
	}
	setLocations(left: string | null, right: string | null, openPane: boolean) {
		this.openedPanes = [
			left !== null && left !== this.leftLoc && (openPane || this.leftLoc === null),
			right !== null && right !== this.rightLoc && (openPane || this.rightLoc === null),
		];
		this.leftLoc = left;
		this.rightLoc = right;
	}

	start() {
		this.restore();
		this.openedPanes = [];
		const resize = () => {
			const width = this.main.clientWidth;
			if (width === this.width) return;
			this.width = width;
			this.update();
		};
		if (window.ResizeObserver) {
			new ResizeObserver(resize).observe(this.main);
		} else {
			window.addEventListener('resize', resize);
		}
		window.addEventListener('popstate', () => this.restore());
		this.main.addEventListener('click', e => {
			if (e.defaultPrevented || e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
			const link = (e.target as Element).closest<HTMLAnchorElement>('a[href]');
			if (!link || link.target || link.hasAttribute('download') || link.origin !== location.origin) return;
			if (link.hash && !this.hashRoutes) return;
			const options = link.hasAttribute('data-close-viewer') ? { keepViewer: false } : undefined;
			if (this.go(new URL(link.href), 'push', options)) e.preventDefault();
		});
	}

	restore() {
		const url = new URL(location.href);
		if (!this.hashRoutes) url.hash = '';
		const route = this.route(url);
		const state = history.state;
		if (!route) {
			this.setLocations(null, null, false);
		} else if (Array.isArray(state)) {
			this.setLocations(state[0], state[1], true);
		} else {
			this.setLocations(route.left ?? state?.leftLoc ?? null, route.right ?? null, true);
		}
		this.pendingScroll = null;
		this.update();
	}

	go(url: URL, mode: 'push' | 'replace' = 'push', options: { keepViewer?: boolean, openPane?: boolean } = {}) {
		const route = this.route(url);
		if (!route) return false;
		const oldLeft = this.leftLoc;
		const oldRight = this.rightLoc;
		const openPane = options.openPane ?? (mode === 'push');
		if (route.right !== undefined) {
			if (oldRight === null) this.listScroll = window.scrollY;
			this.setLocations(oldLeft, route.right, openPane);
		} else {
			const keepViewer = oldRight !== null && (options.keepViewer ?? this.canSplit());
			this.setLocations(route.left, keepViewer ? oldRight : null, openPane);
			if (keepViewer) {
				// the URL bar is always the URL of the rightmost pane
				mode = 'replace';
				url = new URL(location.href);
			}
		}

		const panes = [this.leftLoc, this.rightLoc];
		if (mode === 'replace') {
			history.replaceState(panes, '', url);
		} else if (url.href !== location.href) {
			history.pushState(panes, '', url);
		}
		this.pendingScroll = null;
		if (oldRight !== this.rightLoc) {
			if (this.rightLoc === null) {
				this.pendingScroll = oldLeft === this.leftLoc ? this.listScroll : 0;
			} else if (mode === 'push' && !this.showingLeft()) {
				this.pendingScroll = 0;
			}
		}
		this.update();
		return true;
	}

	applyScroll = () => {
		this.openedPanes = [];
		if (this.pendingScroll === null) return;
		window.scrollTo(0, this.pendingScroll);
		this.pendingScroll = null;
	};
}

export class StickyPanes extends preact.Component<{
	router?: StickyPaneRouter, class?: string, children?: preact.ComponentChildren,
}> {
	listening = false;
	/** Space above each pane */
	offsets: number[] = [];
	observer?: ResizeObserver;

	update = () => this.positionPanes(this.base!.getBoundingClientRect().top);
	positionPanes(top: number) {
		const container = this.base!;
		const paneHeights = Array.from(container.children, pane => pane.getBoundingClientRect().height);
		const height = Math.max(0, ...paneHeights.map((h, i) => (this.offsets[i] ?? 0) + h));
		let bottom = 0;
		for (let i = 0; i < paneHeights.length; i++) {
			const pane = container.children[i] as HTMLElement;
			const paneHeight = paneHeights[i];
			// Clamp position at viewport edges
			const inset = Math.min(0, Math.max(window.innerHeight - paneHeight, top + (this.offsets[i] ?? 0)));
			pane.style.top = `${inset}px`;
			// Clamp position at the start and end of the container
			this.offsets[i] = Math.max(0, Math.min(inset - top, height - paneHeight));
			bottom = Math.max(bottom, this.offsets[i] + paneHeight);
		}
		container.style.minHeight = `${bottom}px`;
	}

	start() {
		this.listening = true;
		window.addEventListener('scroll', this.update, { passive: true });
		window.addEventListener('resize', this.update);
		if (window.ResizeObserver) {
			this.observer = new ResizeObserver(this.update);
			for (const pane of this.base!.children) this.observer.observe(pane);
		}
	}
	stop() {
		this.listening = false;
		window.removeEventListener('scroll', this.update);
		window.removeEventListener('resize', this.update);
		this.observer?.disconnect();
		this.offsets = [];
		this.base!.style.minHeight = '';
		for (const pane of this.base!.children) (pane as HTMLElement).style.top = '';
	}
	override componentDidMount() {
		if (!this.props.router || this.props.router.isSplit()) {
			this.start();
			this.update();
		}
	}
	override getSnapshotBeforeUpdate() {
		const router = this.props.router;
		if (!router?.isSplit() || !router.openedPanes.includes(true)) return null;
		const container = this.base!;
		const { top } = container.getBoundingClientRect();
		if (top >= 0) return null;
		return router.openedPanes.map((isNew, i) => {
			if (isNew) return { top: 0 };
			const pane = this.listening ? container.children[i] : container;
			const anchor = this.listening ? null : container.querySelector('a:hover, a:focus');
			// A pane can rewrap when it becomes a sidebar, so this stores the clicked link's position.
			return { top: pane.getBoundingClientRect().top, anchor, anchorTop: anchor?.getBoundingClientRect().top };
		});
	}
	override componentDidUpdate(
		prev: this['props'], state: unknown, snapshot: ReturnType<this['getSnapshotBeforeUpdate']>
	) {
		if (this.props.router && !this.props.router.isSplit()) {
			if (this.listening) this.stop();
			return;
		}
		const starting = !this.listening;
		if (starting) this.start();
		if (snapshot) {
			const container = this.base!;
			const tops = snapshot.map(({ top, anchor, anchorTop }, i) => {
				if (!anchor || !container.children[i].contains(anchor)) return top;
				const offset = anchor.getBoundingClientRect().top - container.children[i].getBoundingClientRect().top;
				return anchorTop! - offset;
			});
			// Put the highest pane at the container origin, trimming the offset shared by all panes.
			const top = Math.min(...tops);
			const scrollY = window.scrollY + container.getBoundingClientRect().top - top;
			this.offsets = tops.map(paneTop => paneTop - top);
			this.positionPanes(top);
			window.scrollTo({ top: scrollY, behavior: 'instant' });
		} else if (starting) {
			this.update();
		}
	}
	override componentWillUnmount() {
		if (this.listening) this.stop();
	}
	override render() {
		const { router, children } = this.props;
		if (!router) return <div class={this.props.class}>{children}</div>;
		if (router.leftLoc === null && router.rightLoc === null) {
			return <section class="section">
				<h1>Not Found</h1>
				<p>We don't recognize this URL.</p>
			</section>;
		}
		const className = this.props.class ? this.props.class + ' sticky-panes' : 'sticky-panes';
		if (!router.isSplit()) return <div class={className}>{children}</div>;
		const [left, right] = router.splitMinWidths();
		const style = {
			'--left-split-min': `${left}px`,
			'--right-split-min': `${right}px`,
			gap: router.gap,
		};
		return <div class={className + ' split'} style={style}>{children}</div>;
	}
}
