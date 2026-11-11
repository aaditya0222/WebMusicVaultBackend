import app from "./app";
import connectDb from "./config/config";
import gracefulShutdown from "./config/shutdown";
import { env } from "./config/env";
import "./config/passport";
import { extractMetaData } from "./scripts/extractMetadataAndUploadToDb";

const startServer = async (): Promise<void> => {
  try {
    await connectDb();
    const server = app.listen(env.PORT, () =>
      console.log("Successfully started server on port ", env.PORT),
    );
    gracefulShutdown(server);

    // await extractMetaData();
  } catch (error) {
    if (error instanceof Error) {
      console.error(
        "Error while starting the server: ",
        error.message,
        "\n",
        error,
      );
    } else {
      console.error("Error: ", error);
    }
    process.exit(1);
  }
};

startServer();
