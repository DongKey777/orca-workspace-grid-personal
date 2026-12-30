export const releaseChannel = { key: "e09df1fd3ea042d33530", cluster: "ap3" };
export const releaseChannelName = "personal-grid-releases";
export const releaseEvent = "release.changed";

export function validChannel(channel) {
  return (
    typeof channel?.key === "string" &&
    /^[A-Za-z0-9_-]{1,64}$/.test(channel.key) &&
    typeof channel.cluster === "string" &&
    /^[a-z][a-z0-9]{0,15}$/.test(channel.cluster)
  );
}
