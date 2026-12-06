import Document, { Head, Html, Main, NextScript } from "next/document";

export default class PagesDocument extends Document {
  render() {
    const lang = this.props.__NEXT_DATA__.props.pageProps?.lang === "en" ? "en" : "ru";
    return (
      <Html lang={lang} data-eventhub-theme="">
        <Head />
        <body>
          <Main />
          <NextScript />
        </body>
      </Html>
    );
  }
}
