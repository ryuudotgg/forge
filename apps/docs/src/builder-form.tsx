"use client";

import { type ReactNode, useEffect, useRef } from "react";
import { type BuilderMemory, type Framework, mountBuilder } from "./builder.ts";

export function BuilderForm({
	children,
	presets,
	frameworks,
}: {
	children: ReactNode;
	presets: readonly unknown[];
	frameworks: readonly Framework[];
}) {
	const form = useRef<HTMLFormElement>(null);
	const memory = useRef<BuilderMemory>({
		listOrder: {},
		explicitPlatforms: false,
	});

	useEffect(() => {
		const node = form.current;
		if (!node) return;

		return mountBuilder(node, {
			presets,
			frameworks,
			memory: memory.current,
		});
	}, [presets, frameworks]);

	return (
		<form autoComplete="off" id="builder" noValidate ref={form}>
			{children}
		</form>
	);
}
