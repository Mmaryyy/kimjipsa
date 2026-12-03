import Image from "next/image";
import { projectPhotoUrl } from "@/entities/project";

export default function ChoicePhoto({
  projectId,
  photoId,
  large = false,
}: {
  projectId: string;
  photoId: string;
  large?: boolean;
}) {
  return (
    <Image
      src={projectPhotoUrl(projectId, photoId, !large)}
      alt=""
      fill
      unoptimized
      sizes={large ? "(max-width: 640px) 90vw, 490px" : "56px"}
      className="object-cover"
    />
  );
}
