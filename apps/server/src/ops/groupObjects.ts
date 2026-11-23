/** 删除群在 R2 的全部对象：归档段与图片按 groupId 分前缀。 */
export async function deleteGroupObjects(bucket: R2Bucket, groupId: string): Promise<void> {
  for (const prefix of [`group-archive/${groupId}/`, `group-media/${groupId}/`]) {
    for (;;) {
      const listed = await bucket.list({ prefix, limit: 1000 });
      if (listed.objects.length === 0) break;
      await bucket.delete(listed.objects.map((object) => object.key));
    }
  }
}
