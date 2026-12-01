<script lang="ts" generics="T">
	import { onMount, tick, type Snippet } from 'svelte';
	import H2 from '../fonts/H2.svelte';

	/**
	 * One page of a list split over several pages (experiences, personal projects):
	 * shows the items from `start`, measures them once rendered and hands the first
	 * one that does not fit to the next page.
	 */
	interface Props {
		title: string;
		items: T[];
		/** Stable key of an item */
		key: (item: T) => string;
		/** Index of the first item shown on this page */
		start: number;
		/** Called with the index of the first item that does not fit, to create the next page */
		addPage: (startIndex: number) => void;
		item: Snippet<[T]>;
	}

	let { title, items, key, start, addPage, item }: Props = $props();

	let container: HTMLDivElement;
	// Number of items shown on this page (all at first, reduced after measuring)
	let count = $state<number | null>(null);

	const visible = $derived(items.slice(start, count === null ? undefined : start + count));

	onMount(async () => {
		await tick();
		const bottom = container.offsetTop + container.offsetHeight;
		const children = [...container.children] as HTMLElement[];
		const overflow = children.findIndex((el) => el.offsetTop + el.offsetHeight > bottom);
		// At least one item per page, to avoid an infinite loop when a single item is too long
		if (overflow > 0) {
			count = overflow;
			addPage(start + overflow);
		}
	});
</script>

<div class="flex h-full w-full flex-col py-7">
	<H2>{title.toUpperCase()}</H2>
	<div bind:this={container} class="min-h-0 w-full flex-1">
		{#each visible as entry (key(entry))}
			{@render item(entry)}
		{/each}
	</div>
</div>
