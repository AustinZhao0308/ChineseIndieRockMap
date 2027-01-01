export const communityImageLimit = 9;
// Nine 300 KiB JPEGs expand to 3.52 MiB of base64 before the other JSON fields.
// Retry verification posts the same payload, so both routes need this allowance.
export const communityBodyLimit = "4mb";
