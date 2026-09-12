"use strict";

/**
 * Calendar-date helpers. All dates are local calendar dates in YYYY-MM-DD
 * form and are compared as strings (lexicographic order equals date order).
 */

/**
 * @param {number} value
 * @param {number} [width]
 * @returns {string}
 */
function pad(value, width = 2) {
  return String(value).padStart(width, "0");
}

/**
 * @param {Date} date
 * @returns {string} local calendar day
 */
function localDay(date) {
  return (
    pad(date.getFullYear()) + "-" + pad(date.getMonth() + 1) + "-" + pad(date.getDate())
  );
}

/**
 * @param {Date} date
 * @returns {string} HHmmss in local time
 */
function localTime(date) {
  return pad(date.getHours()) + pad(date.getMinutes()) + pad(date.getSeconds());
}

/**
 * Filename timestamp used for task/fragment filenames.
 * @param {Date} date
 * @returns {string} YYYY-MM-DD-HHmmss
 */
function filenameTimestamp(date) {
  return localDay(date) + "-" + localTime(date);
}

/**
 * @param {string} day
 * @returns {Date | null} local noon for the day, or null when invalid
 */
function parseDay(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const parts = day.split("-").map(Number);
  const date = new Date(parts[0], parts[1] - 1, parts[2], 12, 0, 0, 0);
  if (
    date.getFullYear() !== parts[0] ||
    date.getMonth() !== parts[1] - 1 ||
    date.getDate() !== parts[2]
  ) {
    return null;
  }
  return date;
}

/**
 * @param {string} day
 * @param {number} delta
 * @returns {string | null} day shifted by delta calendar days
 */
function addDays(day, delta) {
  const date = parseDay(day);
  if (!date) return null;
  date.setDate(date.getDate() + delta);
  return localDay(date);
}

/**
 * @param {string} a
 * @param {string} b
 * @returns {number}
 */
function compareDay(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Offset label for one instant, e.g. "-05:00".
 * @param {Date} date
 * @returns {string}
 */
function offsetLabel(date) {
  const minutes = -date.getTimezoneOffset();
  const sign = minutes < 0 ? "-" : "+";
  const absolute = Math.abs(minutes);
  return sign + pad(Math.floor(absolute / 60)) + ":" + pad(absolute % 60);
}

/**
 * Timed instant for a calendar day and wall-clock time in the device zone,
 * retaining the offset that applied at that local date (contract C5). The
 * offset is part of the stored value, so day membership never depends on the
 * zone the record is later read in.
 * @param {string} day
 * @param {string} time HH:MM or HH:MM:SS
 * @returns {string | null} ISO datetime with offset, or null for invalid input
 */
function timedAt(day, time) {
  const date = parseDay(day);
  if (!date) return null;
  const match = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(String(time == null ? "" : time).trim());
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  const seconds = match[3] ? Number(match[3]) : 0;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  const requestedDay = localDay(date);
  date.setHours(hours, minutes, seconds, 0);
  // A local wall-clock time can be nonexistent (the spring-forward gap) or
  // ambiguous (the fall-back repeat). The Date constructor silently shifts a
  // nonexistent time to a different instant, so a mismatch between the
  // requested components and the resulting local components is rejected
  // instead of storing a time the author never chose.
  if (
    localTime(date) !== pad(hours) + pad(minutes) + pad(seconds) ||
    localDay(date) !== requestedDay
  ) {
    return null;
  }
  return (
    localDay(date) +
    "T" +
    pad(hours) +
    ":" +
    pad(minutes) +
    ":" +
    pad(seconds) +
    offsetLabel(date)
  );
}

/**
 * Sunday-start week for a calendar day. The resolver is pure calendar
 * arithmetic, not Moment locale data, so the week identity cannot change with
 * the app locale (contract C5).
 * @param {string} day
 * @returns {string | null}
 */
function weekStart(day) {
  const date = parseDay(day);
  if (!date) return null;
  date.setDate(date.getDate() - date.getDay());
  return localDay(date);
}

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

/**
 * Short display label for a calendar day.
 * @param {string} day
 * @param {boolean} [includeYear]
 * @returns {string | null}
 */
function formatDay(day, includeYear = true) {
  const date = parseDay(day);
  if (!date) return null;
  const base = MONTH_LABELS[date.getMonth()] + " " + date.getDate();
  return includeYear ? base + ", " + date.getFullYear() : base;
}

/**
 * Display label for the Sunday-through-Saturday range of a week. Both ends
 * derive from the same Sunday identity; the year is repeated only when the
 * week crosses a year boundary.
 * @param {string} day any calendar day in the week
 * @returns {string | null}
 */
function formatWeekRange(day) {
  const start = weekStart(day);
  if (!start) return null;
  const end = addDays(start, 6);
  const sameYear = start.slice(0, 4) === end.slice(0, 4);
  return formatDay(start, !sameYear) + " \u2013 " + formatDay(end, true);
}

module.exports = {
  pad,
  localDay,
  localTime,
  offsetLabel,
  timedAt,
  filenameTimestamp,
  parseDay,
  addDays,
  compareDay,
  weekStart,
  formatDay,
  formatWeekRange,
};
