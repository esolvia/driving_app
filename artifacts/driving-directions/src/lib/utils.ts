export function cn(...inputs: (string | undefined | null | false)[]) {
  return inputs.filter(Boolean).join(" ");
}

export function formatDistance(meters: number): string {
  const miles = meters * 0.000621371;
  if (miles < 0.1) {
    const feet = meters * 3.28084;
    return `${Math.round(feet / 10) * 10} ft`;
  }
  if (miles < 10) {
    return `${miles.toFixed(1)} mi`;
  }
  return `${Math.round(miles)} mi`;
}

export function formatDuration(seconds: number): string {
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m`;
}

export function getManeuverInstruction(step: any): string {
  const maneuver = step.maneuver;
  const name = step.name || 'unnamed road';
  const type = maneuver.type;
  const modifier = maneuver.modifier;

  if (type === 'turn') {
    return `Turn ${modifier?.replace('-', ' ') || ''} onto ${name}`;
  } else if (type === 'new name') {
    return `Continue onto ${name}`;
  } else if (type === 'depart') {
    return `Head ${modifier || ''} on ${name}`;
  } else if (type === 'arrive') {
    return `Arrive at destination`;
  } else if (type === 'roundabout') {
    return `Take the roundabout and exit onto ${name}`;
  } else if (type === 'on ramp') {
    return `Take the ramp onto ${name}`;
  } else if (type === 'off ramp') {
    return `Take the exit onto ${name}`;
  } else if (type === 'fork') {
    return `Keep ${modifier || ''} at the fork onto ${name}`;
  } else if (type === 'end of road') {
    return `Turn ${modifier || ''} at the end of the road onto ${name}`;
  } else if (type === 'merge') {
    return `Merge onto ${name}`;
  }

  return `${type} onto ${name}`;
}
