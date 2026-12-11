import Layout from "../Layout/index.js";
import {getRelativeRoot} from "../../helpers.js";

export default {
    components: {
        // Toc,
        // Comment,
        Layout,
        // Newsletter: () => import('@theme/components/Newsletter.vue'),
    },
    inject: ['store'],
    created() {
      // console.log('post page', this.$route.params.postId);
    },
    computed: {
        post() {
            if (this.store.currentPost) {
                return this.store.currentPost;
            }
            return this.store.posts[this.store.indexById[this.$route.params.postId]];
        },
        contentRoot() {
            return (this.store.blogRoot || getRelativeRoot(this.$route.path)) + 'content/';
        },
    },
    methods: {
        contentUrl(content) {
            const extension = content.extension ? `.${content.extension}` : '';
            return content.url && content.url !== content.storageId
                ? content.url
                : this.contentRoot + content.storageId + extension;
        },
    },
    template: `
      <layout>
      <template #page>
        <div id="vuepress-theme-blog__post-layout">
          <article
              class="wrapper vuepress-blog-theme-content"
              itemscope
              itemtype="https://schema.org/BlogPosting"
          >
            <header>
              <h1 v-if="post.title || (store.blogRoot && post.pageTitle)">{{post.title || post.pageTitle}}</h1>
              <p v-if="post.description" class="post-description">{{post.description}}</p>
              <p v-if="post.accessMessage">{{post.accessMessage}}</p>
              <!--            <h1 class="post-title" itemprop="name headline">-->
              <!--              {{ $frontmatter.title }}-->
              <!--            </h1>-->
<!--              <PostMeta-->
<!--                  :tags="$frontmatter.tags"-->
<!--                  :author="$frontmatter.author"-->
<!--                  :date="$frontmatter.date"-->
<!--                  :location="$frontmatter.location"-->
<!--              />-->
            </header>
            <div class="post-page-content">
              <div v-for="c in post.contents">
                <p v-if="c.type === 'text' && c.isPlainText" class="plain-text-content">{{c.text}}</p>
                <div v-else-if="c.type === 'text' && c.view === 'contents'" v-html="c.text"></div>
                <img v-if="c.type === 'image'" :src="contentUrl(c)">
                <video v-if="c.type === 'video'" controls>
                  <source :src="contentUrl(c)" :type="c.mimeType || 'video/mp4'">
                  Your browser does not support the video tag.
                </video>
                <a v-if="c.type === 'file'" :href="contentUrl(c)">{{c.name || 'Download file'}}</a>
              </div>
            </div>
          </article>
          <!--        <Toc />-->
        </div>
      </template>
      </layout>
    `
}
