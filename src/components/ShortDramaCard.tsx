'use client';

import { useRouter } from 'next/navigation';

import { ShortDramaItem } from '@/lib/types';
import { processImageUrl } from '@/lib/utils';

interface ShortDramaCardProps {
  item: ShortDramaItem;
}

/** 短剧卡片：竖版封面 + 完结/集数角标，点击复用现有播放页 */
export default function ShortDramaCard({ item }: ShortDramaCardProps) {
  const router = useRouter();

  const handleClick = () => {
    router.push(
      `/play?source=${item.source}&id=${item.id}&title=${encodeURIComponent(
        item.title
      )}${item.year ? `&year=${item.year}` : ''}&stype=tv`
    );
  };

  return (
    <div
      className='group cursor-pointer'
      onClick={handleClick}
      title={item.title}
    >
      <div className='relative aspect-[2/3] rounded-xl overflow-hidden bg-gray-300 dark:bg-gray-700 shadow-md group-hover:shadow-xl transition-shadow duration-200'>
        {item.poster ? (
          <img
            src={processImageUrl(item.poster)}
            alt={item.title}
            loading='lazy'
            className='w-full h-full object-cover group-hover:scale-105 transition-transform duration-300'
          />
        ) : (
          <div className='w-full h-full flex items-center justify-center text-gray-500 dark:text-gray-400 text-sm px-2 text-center'>
            {item.title}
          </div>
        )}
        {item.remarks && (
          <span className='absolute left-1.5 bottom-1.5 max-w-[90%] truncate px-1.5 py-0.5 rounded bg-black/70 text-white text-[11px] leading-tight'>
            {item.remarks}
          </span>
        )}
        <span className='absolute right-1.5 top-1.5 px-1.5 py-0.5 rounded bg-green-600/85 text-white text-[11px] leading-tight'>
          {item.source_name}
        </span>
      </div>
      <p className='mt-2 text-sm text-gray-800 dark:text-gray-200 truncate group-hover:text-green-600 dark:group-hover:text-green-400 transition-colors'>
        {item.title}
      </p>
      <p className='text-xs text-gray-500 dark:text-gray-400 truncate'>
        {item.category}
        {item.year ? ` · ${item.year}` : ''}
      </p>
    </div>
  );
}
