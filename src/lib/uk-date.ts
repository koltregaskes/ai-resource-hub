const clockOptions = {
  timeZone: 'Europe/London', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZoneName: 'short',
} as const;

const ukClock = new Intl.DateTimeFormat('en-GB', clockOptions);
const ukDateTime = new Intl.DateTimeFormat('en-GB', {
  ...clockOptions, day: 'numeric', month: 'short', year: 'numeric',
});

export const formatUkTime = (value: string) => ukClock.format(new Date(value));
export const formatUkDateTime = (value: string) => ukDateTime.format(new Date(value));
