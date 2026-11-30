import type {AppContext} from '../../app/context.js';
import {icon} from '../../core/icons.js';
import {pageHeading} from '../../core/navigation.js';
import {blogArticle,blogCover,blogMeta,blogText,type BlogPost} from './markdown.js';

export async function showBlog(context: AppContext, slug: string | undefined, page: number, version: number) {
    const back = slug ? {href:'#blog',backLabel:'Blog'} : {href:'#settings/about',backLabel:'About Gather'};
    const heading = (title: string) => pageHeading(title,back);
    const current = () => version===context.routeVersion;
    context.loading('Loading blog…');
    try {
        const response = await fetch(context.apiURL(slug?'/api/blog/'+encodeURIComponent(slug):'/api/blog?page='+page),{signal:AbortSignal.timeout(8000)});
        if (!current()) return;
        if (response.status===404 && slug) {
            context.shell(`<main class="page blog-page">${heading('Post unavailable')}</main>`);
            return;
        }
        if (!response.ok && response.status!==404) throw new Error('Could not load the blog.');
        const data=response.ok?await response.json():{posts:[]};
        if (!current()) return;
        if (slug) {
            context.shell(`<main class="page blog-reading">${blogArticle(data.post,heading)}</main>`);
            return;
        }
        const posts: BlogPost[]=Array.isArray(data.posts)?data.posts:[];
        const cards=posts.map(post=>`<article class="blog-item"><a href="#blog/${encodeURIComponent(post.slug)}">
            ${blogCover(post)}<div>${blogMeta(post)}<h2>${blogText(post.title)}</h2>${post.summary?`<p>${blogText(post.summary)}</p>`:''}</div>${icon('arrow',17)}
        </a></article>`).join('');
        context.shell(`<main class="page blog-page">${heading('Blog')}
            <div class="blog-list">${cards||'<p class="muted">No posts yet.</p>'}</div>
            ${page||data.more?`<nav class="blog-pager" aria-label="Blog pages">${page?`<a class="btn" href="#blog?page=${page-1}">Previous</a>`:''}${data.more?`<a class="btn" href="#blog?page=${page+1}">Next</a>`:''}</nav>`:''}
        </main>`);
    } catch {
        if(current())context.shell(`<main class="page blog-page">${heading('Blog')}<p class="error-note">Could not load the blog.</p></main>`);
    }
}
