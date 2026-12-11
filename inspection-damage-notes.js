export function mechanicalDamageFromNotes(transcript) {
    for (const match of transcript.matchAll(/\bmechanical\s+(dents?|denting)(?:\s+damage)?\b|\bmechanical\s+damage\b/gi)) {
        const preceding = transcript.slice(0, match.index);
        if (/\b(?:no|without|denies|not)(?:\s+(?:visible|any|apparent|signs?\s+of))*\s*$/i.test(preceding)) continue;
        const remainder = transcript.slice(match.index + match[0].length);
        const location = /^\s*(?:on|at|in|near|to)\s+(?:the\s+)?((?:(?:lower|bottom|upper|top|right|left|hand|center|middle)[ -]+)*(?:corner|edge|side|center|middle))\s+of\s+(?:the\s+)?(?:[\w-]+\s+){0,3}?(door|siding|gutter|downspout|fascia|panel|trim|window frame)\b/i.exec(remainder);
        if (location) return `mechanical ${match[1] || 'damage'} at the ${location[1]} of the ${location[2]}`.toLowerCase();
        // Leave component-first wording to the existing dent parser when possible.
        const componentFirst = dictatedDent(transcript);
        if (componentFirst) return componentFirst;
        const component = /^\s*(?:on|at|in|near|to)\s+(?:the\s+)?(?:[\w-]+\s+){0,3}?(door|siding|gutter|downspout|fascia|panel|trim|window frame)\b/i.exec(remainder)?.[1];
        return `mechanical ${match[1] || 'damage'}${component ? ` on the ${component}` : ''}`.toLowerCase();
    }
    return null;
}

export function dictatedDent(transcript) {
    const match = /\b(door|siding|gutter|downspout|fascia|panel|trim|window frame)\b([^.!?;\n]{0,55}?)\b(mechanical\s+)?(dents?|denting)\b/i.exec(transcript);
    if (!match) return null;
    const preceding = transcript.slice(0, match.index).split(/[.!?;\n]/).at(-1);
    if (/\b(?:no|without|denies)\s+(?:visible\s+|any\s+|mechanical\s+)*(?:dents?|denting)\s+(?:on|in|at|to)\s+(?:the\s+)?$/i.test(preceding) ||
        /\b(?:no|without|denies|not)\b/i.test(match[2])) return null;
    const remainder = transcript.slice(match.index + match[0].length);
    const location = /^\s*(?:on|at|in|near|to)\s+(?:the\s+)?((?:(?:lower|bottom|upper|top|right|left|hand|center|middle)[ -]+)*(?:corner|edge|side|center|middle))\b/i.exec(remainder)?.[1];
    return `${match[3] || ''}${match[4]} ${location ? `at the ${location} ` : ''}on the ${match[1]}`.toLowerCase();
}
