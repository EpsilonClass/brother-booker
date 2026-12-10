/** Build a half-open `[start,end)` range literal from ISO timestamps. */
export function toRange(start, end) {
    return `[${new Date(start).toISOString()},${new Date(end).toISOString()})`;
}
export function parseRange(value) {
    if (!value)
        return null;
    const m = /^[[(]"?([^",]*)"?,"?([^",]*)"?[\])]$/.exec(value);
    if (!m)
        return null;
    return { start: new Date(m[1]).toISOString(), end: new Date(m[2]).toISOString() };
}
/** Replace a `tstzrange` column on a row with a `{start, end}` object. */
export function withRange(row, key) {
    return { ...row, [key]: parseRange(row[key]) };
}
