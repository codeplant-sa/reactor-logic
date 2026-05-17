const path = require("path");
const fs = require("fs");
const HtmlWebpackPlugin = require("html-webpack-plugin");

class CopyIntroMediaPlugin {
  apply(compiler) {
    compiler.hooks.afterEmit.tap("CopyIntroMediaPlugin", () => {
      const assets = ["intro-sm.m4v", "intro-poster.jpg"];

      assets.forEach((asset) => {
        const source = path.resolve(__dirname, "public", asset);
        const target = path.resolve(__dirname, "dist", asset);

        if (fs.existsSync(source)) {
          fs.copyFileSync(source, target);
        }
      });
    });
  }
}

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
        test: /\.(png|jpe?g|gif|webp)$/i,
        type: "asset/resource",
        generator: {
          filename: "assets/[name].[contenthash][ext]"
        }
      },
      {
        test: /\.(mp3|ogg|wav|m4v|mp4)$/i,
        type: "asset/resource",
        generator: {
          filename: "assets/[name].[contenthash][ext]"
        }
      }
    ]
  },
  plugins: [
    new HtmlWebpackPlugin({
      template: "./public/index.html"
    }),
    new CopyIntroMediaPlugin()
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
