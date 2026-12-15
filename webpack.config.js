const path = require("path");
const HtmlWebpackPlugin = require("html-webpack-plugin");

module.exports = {
  entry: "./src/index.tsx",
  output: {
    path: path.resolve(__dirname, "dist"),
    filename: "bundle.[contenthash].js",
    clean: true
  },
  resolve: {
    extensions: [".tsx", ".ts", ".js"]
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: "ts-loader",
        exclude: /node_modules/
      },
      {
        test: /\.css$/i,
        use: ["style-loader", "css-loader"]
      },
      {
        test: /\.(png|jpe?g|gif|webp|mp3|ogg|wav|m4v|mp4)$/i,
        type: "asset/resource",
        generator: {
          // Preserve the original intro URLs in both memory and production builds.
          filename: ({ filename }) =>
            /(?:^|[\\/])(?:intro-sm\.m4v|intro-poster\.jpg)$/.test(filename)
              ? "[name][ext]"
              : "assets/[name].[contenthash][ext]"
        }
      }
    ]
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: "./public/index.html"
    })
  ],
  devServer: {
    static: {
      directory: path.join(__dirname, "public")
    },
    port: 3000,
    hot: true,
    historyApiFallback: true,
    client: {
      overlay: true
    }
  }
};
