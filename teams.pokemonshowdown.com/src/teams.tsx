/** @jsx preact.h */
import preact from '../../play.pokemonshowdown.com/js/lib/preact';
import { StickyPaneRouter, StickyPanes } from '../../play.pokemonshowdown.com/src/sticky-panes.tsx';
import { TeamViewer } from './teams-view.tsx';
import { TeamIndex } from './teams-index.tsx';

export const PSRouter = new class extends StickyPaneRouter {
	twoColumns = false;
	override readonly gap = 12;
	twoColumnWidth = 882 + 42;

	override start() {
		try {
			this.twoColumns = localStorage.getItem('teamcolumns') === '2';
		} catch {}
		super.start();
	}

	override route(url: URL) {
		const path = url.pathname.replace(/\/$/, '') || '/';
		if (path === '/' || path === '/search') return { left: path + url.search };
		const match = /^\/view\/([^/]+)$/.exec(path);
		return match ? { right: match[1] } : null;
	}

	override splitMinWidths(): [number, number] {
		// Viewer content plus the section's 40px padding and 2px border.
		return [320, this.twoColumns ? this.twoColumnWidth : 660 + 42];
	}

	setColumns(twoColumns: boolean) {
		this.twoColumns = twoColumns;
		try {
			localStorage.setItem('teamcolumns', twoColumns ? '2' : '1');
		} catch {}
		this.update();
	}
};

class PSTeams extends preact.Component {
	subscription = PSRouter.subscribe(() => this.forceUpdate(PSRouter.applyScroll));

	override componentWillUnmount() {
		this.subscription.unsubscribe();
	}
	override render() {
		return <StickyPanes router={PSRouter}>
			{PSRouter.leftLoc && <div class="left-pane" hidden={!PSRouter.showingLeft()}>
				<TeamIndex loc={PSRouter.leftLoc} />
			</div>}
			{PSRouter.rightLoc && <div class="right-pane">
				<TeamViewer key={PSRouter.rightLoc} loc={PSRouter.rightLoc} />
			</div>}
		</StickyPanes>;
	}
}

PSRouter.start();
preact.render(<PSTeams />, PSRouter.main);
