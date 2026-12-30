import { describe, expect, test } from "bun:test";
import {
	CHANNEL_PERMISSION,
	channelPermissionLevel,
	channelPermissionName,
	parseOwnerRelayBody,
	requiredPermissionForCommand,
} from "../src/permissions";

describe("IM permission levels", () => {
	test("maps configured owners/admins to Minecraft-style levels", () => {
		const config = { owners: ["u-owner"], admins: ["u-admin"] };
		expect(channelPermissionLevel(config, "u-owner")).toBe(CHANNEL_PERMISSION.owner);
		expect(channelPermissionLevel(config, "u-admin")).toBe(CHANNEL_PERMISSION.admin);
		expect(channelPermissionLevel(config, "u-member")).toBe(CHANNEL_PERMISSION.member);
		expect(channelPermissionLevel(config, undefined)).toBe(0);
		expect(channelPermissionName(CHANNEL_PERMISSION.system)).toBe("system");
	});

	test("maps commands to member/admin/owner levels", () => {
		expect(requiredPermissionForCommand("!help")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!commands")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!status")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!ping")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!version")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!stop")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!abort")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!new fresh")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!roleplay")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!roleplay off")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!roleplay status")).toBe(CHANNEL_PERMISSION.member);
		expect(requiredPermissionForCommand("!model {1-1}")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!agent use worker")).toBe(CHANNEL_PERMISSION.owner);
		expect(requiredPermissionForCommand("!workspace bind web")).toBe(CHANNEL_PERMISSION.owner);
		expect(requiredPermissionForCommand("!workspace use web")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!reset")).toBe(CHANNEL_PERMISSION.admin);
		expect(requiredPermissionForCommand("!unknown command")).toBe(CHANNEL_PERMISSION.admin);
	});

	test("parses owner-only !body! direct relay", () => {
		expect(parseOwnerRelayBody("!hello world!")).toBe("hello world");
		expect(parseOwnerRelayBody("!hello")).toBeUndefined();
		expect(parseOwnerRelayBody("!!")).toBeUndefined();
		expect(parseOwnerRelayBody("!   !")).toBeUndefined();
		expect(parseOwnerRelayBody("normal text")).toBeUndefined();
	});
});
