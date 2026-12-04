/** Every zone the runtime knows, with the common ones first. */
export const timeZones = () => {
  const all = typeof Intl.supportedValuesOf === "function" ? Intl.supportedValuesOf("timeZone") : [];
  return ["UTC", "Asia/Kolkata", ...all.filter((z) => z !== "UTC" && z !== "Asia/Kolkata")].map((z) => ({ value: z, label: z }));
};
