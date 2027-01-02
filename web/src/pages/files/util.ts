import { IFile } from '@/interfaces/database/file-manager';

export function isFolderType(type: string) {
  return type === 'folder';
}

export function isKnowledgeBaseType(sourceType: string) {
  return sourceType === 'knowledgebase';
}

export function isSkillsFolder(file: IFile) {
  const lower = file.name.toLowerCase();
  return isFolderType(file.type) && (lower === 'skills' || lower === '.skills');
}

/**
 * The order every view of the file manager shows: the skills entry first,
 * then newest first. Always keep skills/.skills visible in both Python and Go backends.
 */
export function sortFileList(files: IFile[], _skillsEnabled = true) {
  const sortedFiles = [...files].sort((a, b) => {
    const aIsSkills = isSkillsFolder(a);
    const bIsSkills = isSkillsFolder(b);

    if (aIsSkills && !bIsSkills) return -1;
    if (!aIsSkills && bIsSkills) return 1;

    return (b.create_time || 0) - (a.create_time || 0);
  });

  return { files: sortedFiles, hiddenCount: 0 };
}
