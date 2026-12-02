// Choices live at the end, after the prompt. A date marker can precede them.
export function announcementPoll(body: string) {
    const suffix = /(?:\s*\{[^{}]*\}){2,}\s*$/u.exec(body);
    if (!suffix) return {body, options: null};
    const choices = [...suffix[0].matchAll(/\{([^{}]*)\}/gu)];
    if (/^time$/iu.test(choices[0][1])) choices.shift();
    if (choices.length < 2) return {body, options: null};
    const prompt = body.slice(0, suffix.index + choices[0].index).trimEnd();
    const options = choices.map(match => match[1].trim());
    const unique = new Set(options.map(label => label.normalize('NFKC').toLocaleLowerCase('en-US')));
    if (!prompt || options.length > 6 || unique.size !== options.length ||
        options.some(label => !label || label.length > 45 || /[\r\n]/u.test(label) || /^time$/iu.test(label))) {
        const error = new Error('Add a question and 2–6 different choices in braces (up to 45 characters each).');
        error.name = 'EngineError';
        throw error;
    }
    return {body: prompt, options};
}
