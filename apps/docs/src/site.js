const search = document.querySelector("search");
const input = document.querySelector("input");
const results = document.querySelector("#results");
const menu = document.querySelector("button.menu");
const nav = document.querySelector("nav");

if (search && input && results instanceof HTMLElement) {
	const links = Array.from(results.querySelectorAll("a"));
	const empty = results.querySelector("p");

	const filter = () => {
		const query = input.value.trim().toLowerCase();
		const words = query.split(/\s+/);

		let count = 0;
		for (const link of links) {
			const text =
				`${link.textContent} ${link.dataset.content ?? ""}`.toLowerCase();

			link.hidden = !words.every((word) => text.includes(word));
			if (!link.hidden) count++;
		}

		if (empty) empty.hidden = count > 0;
		const best = links.find((link) =>
			link.firstChild?.textContent?.toLowerCase().includes(query),
		);

		results.append(...links);
		if (best) results.prepend(best);
		results.hidden = !query;
	};

	input.addEventListener("input", filter);
	input.addEventListener("focus", filter);
	input.addEventListener("keydown", (event) => {
		if (results.hidden) return;

		const first = results.querySelector("a:not([hidden])");
		if (!(first instanceof HTMLAnchorElement)) return;
		if (event.key === "Enter") first?.click();
		if (event.key === "ArrowDown") {
			event.preventDefault();
			first?.focus();
		}
	});

	document.addEventListener("keydown", (event) => {
		if (
			event.key === "/" &&
			!document.activeElement?.matches("input, select, textarea") &&
			!event.metaKey &&
			!event.ctrlKey
		) {
			event.preventDefault();
			input.focus();
			input.select();
		}

		if (event.key === "Escape" && !results.hidden) {
			input.focus();
			results.hidden = true;
		}
	});

	results.addEventListener("click", () => {
		results.hidden = true;
	});

	document.addEventListener("focusin", (event) => {
		if (event.target instanceof Node && !search.contains(event.target))
			results.hidden = true;
	});

	document.addEventListener("click", (event) => {
		if (event.target instanceof Node && !search.contains(event.target))
			results.hidden = true;
	});
}

if (menu && nav) {
	menu.addEventListener("click", () => {
		menu.setAttribute("aria-expanded", String(nav.classList.toggle("open")));
	});

	nav.addEventListener("click", () => {
		menu.setAttribute("aria-expanded", "false");
		nav.classList.remove("open");
	});
}

for (const button of document.querySelectorAll(".terminal button"))
	button.addEventListener("click", async () => {
		const code = button.closest(".terminal")?.querySelector("code");
		if (!code) return;

		try {
			await navigator.clipboard.writeText(code.textContent);
			button.textContent = "Copied";
		} catch {
			window.getSelection()?.selectAllChildren(code);
			button.textContent = "Copy selection";
		}

		setTimeout(() => {
			button.textContent = "Copy";
		}, 2000);
	});
