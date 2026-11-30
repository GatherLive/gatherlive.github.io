export type BlogPost = {
    slug: string; title: string; summary?: string; body?: string; cover?: string;
    coverAlt?: string; label?: string; publishedAt?: number;
};

export function blogText(value: unknown) {
    return String(value??'').replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
}

export function blogURL(raw: unknown, image = false) {
    if (typeof raw!=='string' || raw.length>2048 || /[\u0000-\u001f\u007f]/.test(raw)) return '';
    if (!image && /^#[a-z0-9/-]*$/i.test(raw)) return raw;
    try {
        const url = new URL(raw);
        if (url.username || url.password || (image ? url.protocol!=='https:' : !['https:','http:'].includes(url.protocol))) return '';
        return url.href;
    } catch { return ''; }
}

function inline(text: string) {
    const tokens = /(!?)\[([^\]\n]{0,200})\]\(([^()\s]{1,2048})\)|`([^`\n]+)`|\*\*([^*\n]+)\*\*|\*([^*\n]+)\*/g;
    let output='',offset=0;
    for (const token of text.matchAll(tokens)) {
        output+=blogText(text.slice(offset,token.index));
        const [raw,image,label,target,code,strong,em]=token;
        if (target) {
            const url=blogURL(target,image==='!');
            if (!url) output+=blogText(label);
            else if (image) output+=`<img src="${blogText(url)}" alt="${blogText(label)}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
            else output+=`<a href="${blogText(url)}"${url.startsWith('#')?'':' target="_blank" rel="noopener noreferrer"'}>${blogText(label)}</a>`;
        } else if (code) output+=`<code>${blogText(code)}</code>`;
        else if (strong) output+=`<strong>${blogText(strong)}</strong>`;
        else output+=`<em>${blogText(em)}</em>`;
        offset=token.index+raw.length;
    }
    return output+blogText(text.slice(offset));
}

export function blogMarkdown(source: string) {
    const blocks: string[] = [];
    let paragraph: string[] = [], list: string[] = [], code: string[] | null = null, listType='';
    const flushParagraph = () => {if(paragraph.length) blocks.push('<p>'+inline(paragraph.join(' '))+'</p>');paragraph=[];};
    const flushList = () => {if(list.length) blocks.push('<'+listType+'>'+list.join('')+'</'+listType+'>');list=[];listType='';};
    const flushCode = () => {blocks.push('<pre><code>'+blogText(code?.join('\n'))+'</code></pre>');code=null;};
    for (const line of String(source??'').replace(/\r\n?/g,'\n').split('\n')) {
        if (/^\s*```/.test(line)) {
            if (code) flushCode();
            else {flushParagraph();flushList();code=[];}
            continue;
        }
        if (code) {code.push(line);continue;}
        const listItem=line.match(/^\s*([-+*]|\d+\.)\s+(.+)$/);
        if (listItem) {
            flushParagraph();
            const type=/^\d/.test(listItem[1])?'ol':'ul';
            if(type!==listType)flushList();
            listType=type;
            list.push('<li>'+inline(listItem[2])+'</li>');
            continue;
        }
        flushList();
        if (!line.trim()) {flushParagraph();continue;}
        const heading=line.match(/^(#{1,6})\s+(.+)$/);
        if (heading) {
            flushParagraph();
            const tag='h'+Math.min(6,heading[1].length+1);
            blocks.push('<'+tag+'>'+inline(heading[2])+'</'+tag+'>');
        } else if (/^\s*>\s?/.test(line)) {
            flushParagraph();
            blocks.push('<blockquote>'+inline(line.replace(/^\s*>\s?/,''))+'</blockquote>');
        } else if (/^\s*---+\s*$/.test(line)) {flushParagraph();blocks.push('<hr>');}
        else paragraph.push(line.trim());
    }
    if (code) flushCode();
    flushParagraph();flushList();
    return blocks.join('');
}

export function blogMeta(post: BlogPost) {
    const date=typeof post.publishedAt==='number'?new Date(post.publishedAt):null;
    return `<div class="blog-meta">${post.label?`<span>${blogText(post.label)}</span>`:''}${date&&Number.isFinite(date.getTime())?`<time datetime="${date.toISOString()}">${blogText(date.toLocaleDateString(undefined,{year:'numeric',month:'short',day:'numeric'}))}</time>`:''}</div>`;
}

export function blogCover(post: BlogPost) {
    const cover=blogURL(post.cover,true);
    return cover?`<img class="blog-cover" src="${blogText(cover)}" alt="${blogText(post.coverAlt)}" decoding="async" referrerpolicy="no-referrer">`:'';
}

export function blogArticle(post: BlogPost, renderHeading?: (title: string) => string) {
    const title = post.title || 'Untitled post';
    const meta = blogMeta(post);
    const header = renderHeading ? renderHeading(title)+meta : `${meta}<h1>${blogText(title)}</h1>`;
    return `<article class="blog-article">${header}${post.summary?`<p class="blog-summary">${blogText(post.summary)}</p>`:''}${blogCover(post)}<div class="blog-body">${blogMarkdown(post.body??'')}</div></article>`;
}
